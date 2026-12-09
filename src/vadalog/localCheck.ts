// Local syntax and semantic check of a Vadalog program with vadalog-lite
// (`vlite`), the in-process interpreter for the Prometheux dialect. No
// `vscode` import: the editor glue is in localDiagnostics.ts.
//
// Two calls, a few milliseconds each:
//   1. `vlite parse -`: syntax, plus what parses but only the engine runs
//      (connectors, SQL/Cypher bodies, functions vlite lacks), as "info".
//   2. `vlite check - --no-data --all`: arity, unbound variables,
//      stratification... without reading any bound file.
import { spawn } from "node:child_process";

export type Severity = "error" | "warning" | "info";

export interface Finding {
  /** 1-based, as vlite reports it. */
  line: number;
  /** 1-based; 0 when vlite gave no column (the whole line). */
  col: number;
  severity: Severity;
  message: string;
  /** Set when vlite doesn't know a function: the editor decides whether it is an engine function. */
  unknownFunction?: string;
  /** Set on "p has no facts and no rules": the editor drops it when another file defines p. */
  emptyPredicate?: string;
}

interface VliteError {
  line?: number | null;
  col?: number | null;
  message: string;
  hint?: string | null;
}

interface ParseAnswer {
  ok: boolean;
  error?: VliteError;
  unsupported?: VliteError[];
  warnings?: string[];
}

interface CheckAnswer {
  ok: boolean;
  error?: VliteError;
  warnings?: string[];
}

const TIMEOUT_MS = 5_000;

/** The binary is missing or can't be started: the caller turns the check off. */
export class VliteUnavailable extends Error {}

/** Run vlite with `input` on stdin; resolves with its stdout. */
export function runVlite(bin: string, args: string[], input: string, signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ["pipe", "pipe", "pipe"], signal, timeout: TIMEOUT_MS });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
    child.on("error", (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT" || error.code === "EACCES") reject(new VliteUnavailable(`${bin}: ${error.code}`));
      else reject(error);
    });
    child.on("close", (code) => {
      // 0 = ok, 1 = the program has an error (reported as JSON); anything else is vlite failing.
      if (code === 0 || code === 1) resolve(stdout);
      else reject(new Error(`vlite exited ${code}: ${stderr.trim().slice(0, 300)}`));
    });
    child.stdin.on("error", () => undefined); // vlite may exit before reading everything
    child.stdin.end(input);
  });
}

function answer<T>(stdout: string): T {
  try {
    return JSON.parse(stdout) as T;
  } catch {
    // An older vlite without `parse`, or one that printed usage: not usable here.
    throw new VliteUnavailable("vlite gave no JSON answer (it needs `vlite parse`, vadalog-lite 0.1 or later)");
  }
}

function finding(error: VliteError, severity: Severity): Finding {
  const message = error.hint ? `${error.message} (${error.hint})` : error.message;
  return { line: error.line ?? 1, col: error.col ?? 0, severity, message };
}

/** Where `name(` first appears, for warnings vlite gives without a position. */
function locate(text: string, name: string): { line: number; col: number } {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(^|[^A-Za-z0-9_])(${escaped})\\s*\\(`, "m").exec(text);
  if (!match) return { line: 1, col: 0 };
  const offset = match.index + match[1].length;
  const before = text.slice(0, offset);
  const line = before.split("\n").length;
  return { line, col: offset - before.lastIndexOf("\n") };
}

/** The first `name` as a whole word from the start of `line` (1-based) on, within the next lines of its rule. */
function locateVariable(text: string, line: number, name: string): { line: number; col: number } | undefined {
  const lines = text.split("\n");
  for (let l = line - 1; l < Math.min(lines.length, line + 20); l++) {
    const match = new RegExp(`(^|[^A-Za-z0-9_$])(${name})(?![A-Za-z0-9_])`).exec(lines[l]);
    if (match) return { line: l + 1, col: match.index + match[1].length + 1 };
  }
  return undefined;
}

/** A vlite warning string ("line 3: ..." or "p has no facts ...") as a finding. */
function warningFinding(text: string, warning: string): Finding | undefined {
  // Descriptive engine annotations (@model, @schema...) are fine; not worth a squiggle.
  if (/is ignored by vadalog-lite$/.test(warning)) return undefined;
  const lined = /^line (\d+): (.*)$/s.exec(warning);
  if (lined) {
    const line = Number(lined[1]);
    const message = lined[2];
    // "variable B appears only once...", "Y in the head of r is not bound...": point at the variable.
    const variable = /^variable ([A-Z_][A-Za-z0-9_]*)\b|^([A-Z][A-Za-z0-9_]*) in the head of /.exec(message);
    const at = variable ? locateVariable(text, line, variable[1] ?? variable[2]) : undefined;
    return { ...(at ?? { line, col: 0 }), severity: "warning", message };
  }
  const named = /^(?:predicate )?([a-z][A-Za-z0-9_]*) (?:has|is used|has the same name)/.exec(warning);
  const at = named ? locate(text, named[1]) : { line: 1, col: 0 };
  const empty = /^([a-z][A-Za-z0-9_]*) has no facts and no rules/.exec(warning)?.[1];
  return { ...at, severity: "warning", message: warning, ...(empty ? { emptyPredicate: empty } : {}) };
}

/** `${name}` placeholders without an @param default: given at run time, so the check gets a stand-in. */
function runtimeParams(text: string): string[] {
  const declared = new Set([...text.matchAll(/@param\(\s*"([^"]+)"/g)].map((m) => m[1]));
  const used = new Set([...text.matchAll(/\$\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}/g)].map((m) => m[1]));
  return [...used].filter((name) => !declared.has(name)).flatMap((name) => ["--param", `${name}=0`]);
}

/**
 * Check `text` with vlite. Throws VliteUnavailable when vlite can't be used. `withFiles`, when
 * given, returns `text` together with the workspace files it uses (with `text` first, on the same
 * lines): the semantic check runs on that, so what other files define is known, and only findings
 * on `text`'s own lines are kept.
 */
export async function checkProgram(
  bin: string,
  text: string,
  signal?: AbortSignal,
  withFiles?: () => Promise<string>,
): Promise<Finding[]> {
  const parsed = answer<ParseAnswer>(await runVlite(bin, ["parse", "-"], text, signal));
  if (!parsed.ok) return parsed.error ? [finding(parsed.error, "error")] : [];

  const findings: Finding[] = [];
  let unknownFunction = false;
  for (const item of parsed.unsupported ?? []) {
    const fn = /^unknown or unsupported function (\S+)/.exec(item.message)?.[1];
    if (fn) {
      unknownFunction = true;
      findings.push({ ...finding(item, "warning"), unknownFunction: fn });
    } else {
      findings.push(finding({ ...item, hint: null }, "info"));
    }
  }
  for (const warning of parsed.warnings ?? []) {
    const f = warningFinding(text, warning);
    if (f) findings.push(f);
  }
  // vlite can't check rules that call a function it doesn't have; the parse findings stand.
  if (unknownFunction) return findings;

  let program = text;
  if (withFiles) {
    try {
      program = await withFiles();
    } catch {
      program = text; // the file alone, as before
    }
  }
  const ownLines = text.split("\n").length;
  const own = (f: Finding) => f.line <= ownLines;
  const checked = answer<CheckAnswer>(
    await runVlite(bin, ["check", "-", "--no-data", "--all", "--json", ...runtimeParams(program)], program, signal),
  );
  if (!checked.ok && checked.error) {
    const f = finding(checked.error, "error");
    if (own(f)) findings.push(f);
  }
  for (const warning of checked.warnings ?? []) {
    const f = warningFinding(program, warning);
    if (f && own(f) && !findings.some((g) => g.line === f.line && g.message === f.message)) findings.push(f);
  }
  return findings;
}
