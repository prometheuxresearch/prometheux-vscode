// Running a Vadalog file locally on vadalog-lite (`vlite run`): no account,
// no compute, milliseconds. No `vscode` import: unit-tested on its own.
//
// A workspace file often uses predicates other files define (the concepts of
// a downloaded ontology, the files of a project): those files are pulled in,
// transitively, without their @output/@post. Relative @bind folders are made
// absolute against each file's own folder, and the run never writes a file:
// the binds of the program's @output predicates are dropped, so their rows
// only come back as results.
import * as path from "node:path";
import { runVlite, VliteUnavailable } from "../vadalog/localCheck";
import { predicateDefinitions } from "../vadalog/symbols";
import type { Evaluation } from "./backend";

export interface SourceFile {
  /** Shown to the user, e.g. "good/org.vada". */
  label: string;
  /** Absolute path, for resolving relative @bind folders. */
  path: string;
  text: string;
}

/** Where a stretch of the assembled program came from. */
export interface SourceSpan {
  label: string;
  path: string;
  /** 1-based line in the assembled program where the file's text starts. */
  startLine: number;
  lineCount: number;
}

export interface Assembly {
  program: string;
  /** The entry file first, then each file pulled in; line numbers match the originals. */
  sources: SourceSpan[];
  /** The files pulled in, in the order they were added. */
  included: string[];
  /** Predicates used but defined nowhere (the run will see them empty). */
  undefined: string[];
}

export interface LocalRun {
  evaluation: Evaluation;
  /** Rows per output before the cap. */
  counts: Record<string, number>;
  truncated: string[];
  warnings: string[];
  ms: number;
}

/** A program error from vlite, with its position in the assembled program. */
export class LocalRunError extends Error {
  constructor(
    message: string,
    readonly line?: number,
    readonly col?: number,
  ) {
    super(message);
  }
}

const STRING = String.raw`"((?:[^"\\]|\\.)*)"`;
const BIND = new RegExp(String.raw`@bind\(\s*${STRING}\s*,\s*${STRING}\s*,\s*${STRING}\s*,\s*${STRING}\s*\)\s*\.`, "g");
const OUTPUT_OR_POST = /@(?:output|post)\([^)]*\)\s*\./g;

/** @output predicates of a text (comments aside). */
function outputs(text: string): Set<string> {
  const code = text.replace(/("(?:[^"\\]|\\.)*")|%[^\n]*/g, (m, s: string | undefined) => s ?? "");
  return new Set([...code.matchAll(new RegExp(String.raw`@output\(\s*${STRING}\s*\)`, "g"))].map((m) => m[1]));
}

/** Absolute bind folders; drop the binds of `dropFor` (outputs that must not be written). */
/** Line breaks of `text`, to keep a replacement on as many lines as what it replaces. */
const breaks = (text: string) => "\n".repeat((text.match(/\n/g) ?? []).length);

/** Absolute bind folders; drop the binds of `dropFor` (outputs that must not be written). Line numbers are kept. */
function rewriteBinds(text: string, dir: string, dropFor: Set<string>): string {
  return text.replace(BIND, (whole, pred: string, source: string, folder: string, file: string) => {
    if (dropFor.has(pred)) return `% (local run: not written) ${whole.replace(/\n/g, " ")}${breaks(whole)}`;
    const absolute = folder.includes("://") || path.isAbsolute(folder) ? folder : path.resolve(dir, folder);
    return `@bind("${pred}", "${source}", ${JSON.stringify(absolute)}, "${file}").${breaks(whole)}`;
  });
}

/** The predicates a program's rule bodies read, from `vlite parse`. */
async function usedPredicates(bin: string, text: string, signal?: AbortSignal): Promise<string[]> {
  const parsed = JSON.parse(await runVlite(bin, ["parse", "-"], text, signal)) as {
    ok: boolean;
    rulesToBodyPredicates?: Record<string, string[]>;
  };
  if (!parsed.ok) return [];
  return [...new Set(Object.values(parsed.rulesToBodyPredicates ?? {}).flat())];
}

/**
 * The entry file plus every workspace file that defines a predicate it (or an
 * included file) uses and doesn't define itself. `definers(name)` lists the
 * files defining `name`.
 */
export async function assemble(
  bin: string,
  entry: SourceFile,
  definers: (name: string) => Promise<SourceFile[]>,
  signal?: AbortSignal,
): Promise<Assembly> {
  const first = rewriteBinds(entry.text, path.dirname(entry.path), outputs(entry.text));
  const parts: string[] = [first];
  const lineCount = (text: string) => text.split("\n").length;
  const sources: SourceSpan[] = [{ label: entry.label, path: entry.path, startLine: 1, lineCount: lineCount(first) }];
  let nextLine = lineCount(first) + 1;
  const included: string[] = [];
  const seen = new Set([entry.path]);
  const defined = new Set(predicateDefinitions(entry.text).map((d) => d.name));
  const undefinedNames = new Set<string>();
  const queue = [entry.text];
  while (queue.length) {
    const text = queue.shift() as string;
    for (const name of await usedPredicates(bin, text, signal)) {
      if (defined.has(name)) continue;
      const files = (await definers(name)).filter((f) => !seen.has(f.path));
      if (!files.length) {
        undefinedNames.add(name);
        continue;
      }
      for (const file of files) {
        seen.add(file.path);
        included.push(file.label);
        for (const d of predicateDefinitions(file.text)) defined.add(d.name);
        const body = rewriteBinds(file.text, path.dirname(file.path), new Set()).replace(OUTPUT_OR_POST, (m) => breaks(m));
        // Joined with "\n\n" plus a header line: the file's text starts two lines further on.
        sources.push({ label: file.label, path: file.path, startLine: nextLine + 2, lineCount: lineCount(body) });
        parts.push(`% ---- from ${file.label} ----\n${body}`);
        nextLine += 2 + lineCount(body);
        queue.push(file.text);
      }
    }
  }
  for (const name of defined) undefinedNames.delete(name);
  return { program: parts.join("\n\n"), sources, included, undefined: [...undefinedNames].sort() };
}

/** The file and line (1-based) of a line of the assembled program. */
export function sourceOf(sources: SourceSpan[], line: number): { label: string; path: string; line: number } | undefined {
  const span = sources.find((s) => line >= s.startLine && line < s.startLine + s.lineCount);
  return span && { label: span.label, path: span.path, line: line - span.startLine + 1 };
}

/** A result value as a Vadalog literal ("a", 2, 2.0, #T, [..]); undefined for a labelled null. */
export function valueLiteral(v: unknown, type?: string): string | undefined {
  if (v === null || v === undefined || (typeof v === "object" && !Array.isArray(v))) return undefined;
  if (typeof v === "boolean") return v ? "#T" : "#F";
  if (typeof v === "number") return type === "DOUBLE" && Number.isInteger(v) ? `${v}.0` : String(v);
  if (Array.isArray(v)) {
    const items = v.map((x) => valueLiteral(x));
    return items.some((x) => x === undefined) ? undefined : `[${items.join(", ")}]`;
  }
  return JSON.stringify(String(v));
}

/** A result row as a Vadalog fact, e.g. reach("a", 2); undefined when a value can't be written (a labelled null). */
export function factLiteral(predicate: string, row: unknown[], types: string[] = []): string | undefined {
  const args = row.map((v, i) => valueLiteral(v, types[i]));
  return args.some((a) => a === undefined) ? undefined : `${predicate}(${args.join(", ")})`;
}

export interface ExplainNode {
  fact: string;
  predicate: string;
  /** "cycle": a fact already on the path above (an aggregate's contributors can lead back). */
  kind: "fact" | "input" | "rule" | "aggregate" | "graph" | "cycle";
  rule?: { line: number; col: number; text: string };
  source?: string;
  contributions?: number;
  /** For aggregates: whether the contributing facts are the children (exact rules only). */
  contributors_listed?: boolean;
  truncated?: boolean;
  children: ExplainNode[];
}

/** Why `fact` holds: its derivation tree, from `vlite explain --json`. */
export async function explainLocal(
  bin: string,
  program: string,
  fact: string,
  params: Record<string, string> = {},
  signal?: AbortSignal,
): Promise<ExplainNode> {
  const flags = Object.entries(params).flatMap(([name, v]) => ["--param", `${name}=${v}`]);
  // As in runLocal: a program without @output is run with --all.
  const all = outputs(program).size === 0 ? ["--all"] : [];
  const stdout = await runVlite(bin, ["explain", "-", fact, "--json", "--depth", "40", ...all, ...flags], program, signal);
  let answer: { ok: boolean; tree?: ExplainNode; error?: { message: string } };
  try {
    answer = JSON.parse(stdout);
  } catch {
    throw new VliteUnavailable("vlite gave no JSON answer (explain --json needs a newer vadalog-lite)");
  }
  if (!answer.ok || !answer.tree) throw new LocalRunError(answer.error?.message ?? "The row could not be explained");
  return answer.tree;
}

interface VliteRunAnswer {
  ok: boolean;
  error?: { line?: number; col?: number; message: string; hint?: string | null };
  outputs?: Record<string, { columns: string[]; count: number; rows: unknown[][]; truncated: boolean }>;
  warnings?: string[];
  stats?: { ms: number };
}

function columnType(rows: unknown[][], index: number): string {
  for (const row of rows) {
    const value = row[index];
    if (value === null || value === undefined) continue;
    if (typeof value === "boolean") return "BOOLEAN";
    if (typeof value === "number") return Number.isInteger(value) ? "INT" : "DOUBLE";
    if (Array.isArray(value)) return "LIST";
    return "STRING";
  }
  return "STRING";
}

/** `${name}` parameters the program uses without an @param default: they need a value to run. */
export function missingParams(program: string): string[] {
  const code = program.replace(/%[^\n]*/g, "");
  const declared = new Set([...code.matchAll(/@param\(\s*"([^"]+)"/g)].map((m) => m[1]));
  const used = new Set([...code.matchAll(/\$\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}/g)].map((m) => m[1]));
  return [...used].filter((name) => !declared.has(name)).sort();
}

/**
 * Run an assembled program; at most `maxRows` rows per output come back. A
 * program without @output shows every predicate it derives. `params` gives
 * `${name}` values (numbers, #T/#F, else text, as vlite reads --param).
 */
export async function runLocal(
  bin: string,
  program: string,
  maxRows: number,
  signal?: AbortSignal,
  params: Record<string, string> = {},
  /** Every derived predicate, not only the @output ones (live results). */
  everything = false,
): Promise<LocalRun> {
  const all = everything || outputs(program).size === 0 ? ["--all"] : [];
  const flags = Object.entries(params).flatMap(([name, value]) => ["--param", `${name}=${value}`]);
  const stdout = await runVlite(
    bin,
    ["run", "-", "--json", "--limit", String(Math.max(0, maxRows)), ...all, ...flags],
    program,
    signal,
  );
  let answer: VliteRunAnswer;
  try {
    answer = JSON.parse(stdout) as VliteRunAnswer;
  } catch {
    throw new VliteUnavailable("vlite gave no JSON answer");
  }
  if (!answer.ok) {
    const e = answer.error ?? { message: "The program failed" };
    throw new LocalRunError(e.hint ? `${e.message} (${e.hint})` : e.message, e.line, e.col);
  }
  const resultSet: Record<string, unknown[]> = {};
  const columnNames: Record<string, string[]> = {};
  const types: Record<string, string[]> = {};
  const counts: Record<string, number> = {};
  const truncated: string[] = [];
  for (const [name, out] of Object.entries(answer.outputs ?? {})) {
    resultSet[name] = out.rows;
    columnNames[name] = out.columns;
    types[name] = out.columns.map((_, i) => columnType(out.rows, i));
    counts[name] = out.count;
    if (out.truncated) truncated.push(name);
  }
  return { evaluation: { resultSet, columnNames, types }, counts, truncated, warnings: answer.warnings ?? [], ms: answer.stats?.ms ?? 0 };
}
