// "Why is this empty?": for a predicate without rows, how many facts match
// after each step of each rule that defines it, and where that drops to zero.
// Probe rules are added to the program, one per body prefix
// (__why_r1_s2(X, Y) <- a(X, Y), b(Y).), and their row counts read from one
// vlite run. The first step that matches nothing is analysed the same way
// when it is a predicate with no rows itself. No `vscode` import.
import { runVlite } from "../vadalog/localCheck";
import { predicateDefinitions } from "../vadalog/symbols";

export interface WhyEmptyStep {
  text: string;
  /** Rows matching the rule body up to and including this step; undefined when not measured. */
  count?: number;
  /** For an atom: the rows it matches on its own (low here, high above: the join is what drops). */
  alone?: number;
  /** For the first step that matches nothing: why its predicate is empty, when it is one. */
  empty?: WhyEmpty;
}

export interface WhyEmptyRule {
  /** 1-based line in the analysed program. */
  line: number;
  text: string;
  steps: WhyEmptyStep[];
  /** Why no step could be measured (e.g. the probes failed to run). */
  note?: string;
}

export interface WhyEmpty {
  predicate: string;
  /** The predicate has rows after all (nothing to explain). */
  rows?: number;
  rules: WhyEmptyRule[];
  /** Neither a rule nor a fact nor an input defines it. */
  undefined?: boolean;
  /** Defined only by facts or an input (no rules) and still empty. */
  inputOnly?: boolean;
}

const QUOTES = new Set(['"', "'", "`"]);

/** Split at top-level occurrences of `sep` (outside brackets and quotes). */
function splitTop(text: string, isSep: (text: string, i: number) => number): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | undefined;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = undefined;
      continue;
    }
    if (QUOTES.has(c)) quote = c;
    else if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth = Math.max(0, depth - 1);
    else if (depth === 0) {
      const len = isSep(text, i);
      if (len) {
        parts.push(text.slice(start, i));
        start = i + len;
        i += len - 1;
      }
    }
  }
  parts.push(text.slice(start));
  return parts.map((p) => p.trim()).filter((p) => p.length);
}

/** A rule's head and body items, e.g. "a(X) <- b(X), X > 1." → { head: "a(X)", body: ["b(X)", "X > 1"] }. */
export function splitRule(rule: string): { head: string; body: string[] } | undefined {
  const text = rule.trim().replace(/\.$/, "");
  const [head, body] = splitTop(text, (t, i) => (t.startsWith("<-", i) || t.startsWith(":-", i) ? 2 : 0));
  if (!head || !body) return undefined;
  const items = splitTop(body, (t, i) => (t[i] === "," ? 1 : 0));
  // An SQL or Cypher body is one opaque step.
  if (/^(select|with|match|optional|call)\s/i.test(body)) return { head, body: [body] };
  return { head, body: items };
}

/** The variables of a text, in order, outside strings; `_` and `_x` are not kept. */
function variables(text: string): string[] {
  const code = text.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, '""');
  const seen = new Set<string>();
  for (const m of code.matchAll(/(?<![A-Za-z0-9_$#:])([A-Z][A-Za-z0-9_]*)(?![A-Za-z0-9_]*\s*\()/g)) seen.add(m[1]);
  return [...seen];
}

/** The predicate a step reads, if it is a plain (non-negated) atom. */
function stepPredicate(step: string): string | undefined {
  return /^([a-z][A-Za-z0-9_]*)\s*\(/.exec(step)?.[1];
}


interface RunAnswer {
  ok: boolean;
  outputs?: Record<string, { count: number }>;
  error?: { message: string };
}

async function counts(bin: string, program: string, names: string[], params: string[], signal?: AbortSignal) {
  const outputs = names.map((n) => `@output("${n}").`).join("\n");
  const stdout = await runVlite(bin, ["run", "-", "--json", "--limit", "0", ...params], `${program}\n${outputs}\n`, signal);
  const answer = JSON.parse(stdout) as RunAnswer;
  if (!answer.ok) throw new Error(answer.error?.message ?? "the probes did not run");
  return Object.fromEntries(Object.entries(answer.outputs ?? {}).map(([n, o]) => [n, o.count]));
}

/**
 * Why `predicate` has no rows in `program` (an assembled local program).
 * `params` are `${name}` values; `depth` limits how far empty steps are followed.
 */
export async function whyEmpty(
  bin: string,
  program: string,
  predicate: string,
  params: Record<string, string> = {},
  depth = 3,
  signal?: AbortSignal,
): Promise<WhyEmpty> {
  const flags = Object.entries(params).flatMap(([n, v]) => ["--param", `${n}=${v}`]);
  const visited = new Set<string>();

  const analyse = async (pred: string, level: number): Promise<WhyEmpty> => {
    visited.add(pred);
    const defs = predicateDefinitions(program).filter((d) => d.name === pred);
    const rules = defs.filter((d) => d.kind === "rule");
    if (!defs.length) return { predicate: pred, rules: [], undefined: true };

    const probes: string[] = [];
    const parts: string[] = [];
    const probe = (name: string, body: string) => {
      const vars = variables(body);
      parts.push(`${name}(${vars.length ? vars.join(", ") : "1"}) <- ${body}.`);
      probes.push(name);
    };
    const parsed = rules.map((d, r) => {
      const text = program.slice(d.clauseStart, d.clauseEnd);
      const split = splitRule(text);
      const line = program.slice(0, d.clauseStart).split("\n").length;
      split?.body.forEach((step, s) => {
        probe(`__why_r${r}_s${s}`, split.body.slice(0, s + 1).join(", "));
        if (s > 0 && stepPredicate(step)) probe(`__why_r${r}_a${s}`, step);
      });
      return { line, text: text.replace(/\s+/g, " ").trim(), split };
    });

    let rowCounts: Record<string, number> = {};
    let note: string | undefined;
    try {
      rowCounts = await counts(bin, `${program}\n${parts.join("\n")}`, [pred, ...probes], flags, signal);
    } catch (error) {
      note = `Could not measure the steps: ${error instanceof Error ? error.message : String(error)}`;
    }
    const total = rowCounts[pred];
    const result: WhyEmpty = { predicate: pred, rules: [] };
    if (total !== undefined && total > 0) result.rows = total;
    if (!rules.length) result.inputOnly = true;

    for (const [r, rule] of parsed.entries()) {
      const steps: WhyEmptyStep[] = (rule.split?.body ?? []).map((text, s) => ({
        text,
        count: rowCounts[`__why_r${r}_s${s}`],
        alone: s === 0 ? rowCounts[`__why_r${r}_s0`] : rowCounts[`__why_r${r}_a${s}`],
      }));
      // Follow the first step that matches nothing even on its own: its predicate is empty too.
      const first = steps.findIndex((s) => s.count === 0);
      const dep = first >= 0 ? stepPredicate(steps[first].text) : undefined;
      if (dep && steps[first].alone === 0 && level < depth && !visited.has(dep)) {
        steps[first].empty = await analyse(dep, level + 1);
      }
      result.rules.push({ line: rule.line, text: rule.text, steps, ...(note ? { note } : {}) });
    }
    return result;
  };

  return analyse(predicate, 0);
}
