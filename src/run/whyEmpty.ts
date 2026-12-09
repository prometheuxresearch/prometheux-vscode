// "Why is this empty?": for a predicate without rows, how many facts match
// after each step of each rule that defines it, and where that drops to zero.
// Probe rules are added to the program, one per body prefix
// (__why_r1_s2(X, Y) <- a(X, Y), b(Y).), and their row counts read from one
// vlite run. The first step that matches nothing is analysed the same way
// when it is a predicate with no rows itself. No `vscode` import.
import { runVlite } from "../vadalog/localCheck";
import { valueLiteral } from "./localRun";
import { predicateDefinitions } from "../vadalog/symbols";

export interface DroppedRow {
  /** The row as it was before the step: variable → value. */
  values: Record<string, unknown>;
  /** Why the step dropped it: 'exposed("C-1", "P-2") holds', 'no b(3)', 'B > 100000 fails (B = 500)'. */
  reason: string;
  /** For a negation: the fact that blocked the row, as a Vadalog literal (it can be explained). */
  blocking?: string;
}

export interface WhyEmptyStep {
  text: string;
  /** The rows this step removed (up to DROPPED_SHOWN), when it removed any. */
  dropped?: { count: number; rows: DroppedRow[] };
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
/** Dropped rows listed per step. */
export const DROPPED_SHOWN = 20;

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
export function variables(text: string): string[] {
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
  outputs?: Record<string, { count: number; rows?: unknown[][] }>;
  error?: { message: string };
}

/** Rows of `names` (at most `limit` each) and their counts. */
async function rowsOf(bin: string, program: string, names: string[], params: string[], limit: number, signal?: AbortSignal) {
  const outputs = names.map((n) => `@output("${n}").`).join("\n");
  const stdout = await runVlite(bin, ["run", "-", "--json", "--limit", String(limit), ...params], `${program}\n${outputs}\n`, signal);
  const answer = JSON.parse(stdout) as RunAnswer;
  if (!answer.ok) throw new Error(answer.error?.message ?? "the probes did not run");
  return answer.outputs ?? {};
}

/** `text` with each variable in `values` written as its value (outside strings). */
function substitute(text: string, values: Record<string, unknown>): string {
  return text.replace(/("(?:[^"\\]|\\.)*")|(?<![A-Za-z0-9_$#:])([A-Z][A-Za-z0-9_]*)(?![A-Za-z0-9_]*\s*\()/g, (whole, str, name) => {
    if (str || !(name in values)) return whole;
    return valueLiteral(values[name]) ?? whole;
  });
}

/** A plain value for a label: strings unquoted. */
const plain = (v: unknown) => (typeof v === "string" ? v : (valueLiteral(v) ?? "_"));

/** The label of a dropped row: its value, or `X = 1, Y = "a"`. */
export function droppedLabel(values: Record<string, unknown>): string {
  const entries = Object.entries(values);
  const text = entries.length === 1 ? plain(entries[0][1]) : entries.map(([k, v]) => `${k} = ${plain(v)}`).join(", ");
  return text.length > 80 ? `${text.slice(0, 79)}…` : text;
}

/** An atom's predicate and argument texts: "exposed(C, _)" → ["exposed", ["C", "_"]]. */
function atomParts(atom: string): [string, string[]] | undefined {
  const m = /^([a-z][A-Za-z0-9_]*)\s*\((.*)\)\s*$/s.exec(atom.trim());
  if (!m) return undefined;
  return [m[1], splitTop(m[2], (t, i) => (t[i] === "," ? 1 : 0))];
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

    /**
     * For each step that lost rows, which ones and why: the rows of the prefix before it with no
     * match after it (__drop), and for a negation, the facts that blocked them (__block). One run.
     */
    const dropped = async (ruleSteps: WhyEmptyStep[][], probeRules: string[]) => {
      const extra: string[] = [];
      const names: string[] = [];
      const jobs: { r: number; s: number; prevVars: string[]; atom?: string; atomArgs?: string[]; atomName?: string }[] = [];
      ruleSteps.forEach((steps, r) => {
        const body = steps.map((st) => st.text);
        steps.forEach((step, s) => {
          const before = s > 0 ? steps[s - 1].count : undefined;
          if (before === undefined || step.count === undefined || step.count >= before) return;
          const prevVars = variables(body.slice(0, s).join(", "));
          const curVars = variables(body.slice(0, s + 1).join(", "));
          if (!prevVars.length) return;
          const vars = prevVars.join(", ");
          extra.push(`__keep_r${r}_s${s}(${vars}) <- __why_r${r}_s${s}(${curVars.length ? curVars.join(", ") : "1"}).`);
          extra.push(`__drop_r${r}_s${s}(${vars}) <- __why_r${r}_s${s - 1}(${vars}), not __keep_r${r}_s${s}(${vars}).`);
          names.push(`__drop_r${r}_s${s}`);
          const job: (typeof jobs)[number] = { r, s, prevVars };
          const negated = /^(?:~|not\s+)(.*)$/s.exec(step.text)?.[1];
          if (negated) {
            // Name each `_` so the blocking fact comes back whole.
            let n = 0;
            const atom = negated.replace(/(?<![A-Za-z0-9_])_(?![A-Za-z0-9_])/g, () => `ZzAny${n++}`);
            const parts = atomParts(atom);
            if (parts) {
              const head = [...new Set([...prevVars, ...variables(atom)])];
              extra.push(`__block_r${r}_s${s}(${head.join(", ")}) <- __drop_r${r}_s${s}(${vars}), ${atom}.`);
              names.push(`__block_r${r}_s${s}`);
              Object.assign(job, { atom, atomName: parts[0], atomArgs: parts[1] });
            }
          }
          jobs.push(job);
        });
      });
      if (!jobs.length) return;
      let outputs: Record<string, { count: number; rows?: unknown[][] }>;
      try {
        outputs = await rowsOf(bin, `${program}\n${probeRules.join("\n")}\n${extra.join("\n")}`, names, flags, 100, signal);
      } catch {
        return; // counts stand without the rows
      }
      for (const job of jobs) {
        const step = ruleSteps[job.r][job.s];
        const drop = outputs[`__drop_r${job.r}_s${job.s}`];
        if (!drop) continue;
        const block = outputs[`__block_r${job.r}_s${job.s}`];
        const blockVars = block && job.atom ? [...new Set([...job.prevVars, ...variables(job.atom)])] : [];
        const rows = (drop.rows ?? []).slice(0, DROPPED_SHOWN).map((row): DroppedRow => {
          const values = Object.fromEntries(job.prevVars.map((v, i) => [v, row[i]]));
          if (job.atomName && job.atomArgs) {
            const hit = (block?.rows ?? []).find((b) => job.prevVars.every((v, i) => JSON.stringify(b[i]) === JSON.stringify(row[i])));
            if (hit) {
              const bound = Object.fromEntries(blockVars.map((v, i) => [v, hit[i]]));
              const args = job.atomArgs.map((a) => (/^[A-Z]/.test(a.trim()) ? (valueLiteral(bound[a.trim()]) ?? a) : a.trim()));
              const blocking = `${job.atomName}(${args.join(", ")})`;
              return { values, reason: `${blocking} holds`, blocking };
            }
            return { values, reason: `${substitute(step.text.replace(/^(~|not\s+)/, ""), values)} holds` };
          }
          if (stepPredicate(step.text)) return { values, reason: `no ${substitute(step.text, values)}` };
          const used = variables(step.text).filter((v) => v in values);
          const shown = used.map((v) => `${v} = ${valueLiteral(values[v]) ?? "_"}`).join(", ");
          return { values, reason: `${step.text} fails${shown ? ` (${shown})` : ""}` };
        });
        step.dropped = { count: drop.count, rows };
      }
    };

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

    const ruleSteps: WhyEmptyStep[][] = parsed.map((rule, r) =>
      (rule.split?.body ?? []).map((text, s) => ({
        text,
        count: rowCounts[`__why_r${r}_s${s}`],
        alone: s === 0 ? rowCounts[`__why_r${r}_s0`] : rowCounts[`__why_r${r}_a${s}`],
      })),
    );
    if (!note) await dropped(ruleSteps, parts);

    for (const [r, rule] of parsed.entries()) {
      const steps = ruleSteps[r];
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
