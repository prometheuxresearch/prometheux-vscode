// "Evaluate selection": the rows a piece of a rule body matches, on its own.
// The selection (or the body item under the cursor) becomes one probe rule,
// `selection(Vars) <- <the selected items>.`, added to the file's local run.
// No `vscode` import (unit-tested).
import { predicateDefinitions } from "../vadalog/symbols";
import { splitRule, variables } from "./whyEmpty";

export interface SelectionProbe {
  /** The probe's predicate: `selection`, or `selection_2`… when the program already has one. */
  name: string;
  columns: string[];
  /** The probe rule to append to the program. */
  rule: string;
  /** What was evaluated, as written (for titles). */
  items: string[];
}

/** The rule clause around `offset`, as [start, end) offsets. */
function ruleAt(text: string, offset: number): { start: number; end: number } | undefined {
  const rule = predicateDefinitions(text).find((d) => d.kind === "rule" && d.clauseStart <= offset && offset <= d.clauseEnd);
  return rule && { start: rule.clauseStart, end: rule.clauseEnd };
}

/** The top-level body item of the rule `clause` (starting at `start`) that holds `offset`. */
function itemAt(text: string, clause: { start: number; end: number }, offset: number): string | undefined {
  const source = text.slice(clause.start, clause.end);
  const split = splitRule(source);
  if (!split) return undefined;
  const arrow = source.search(/<-|:-/);
  if (clause.start + arrow > offset) return undefined; // on the head
  let from = arrow + 2;
  for (const item of split.body) {
    const at = source.indexOf(item, from);
    if (at < 0) continue;
    if (offset <= clause.start + at + item.length) return item;
    from = at + item.length;
  }
  return split.body.at(-1);
}

/**
 * The probe for the text between `start` and `end` in `text` (an empty selection: the body item at
 * `start`). Throws with a message for the user when there is nothing to evaluate.
 */
export function selectionProbe(text: string, start: number, end: number): SelectionProbe {
  let selected = text.slice(start, end).trim();
  if (!selected) {
    const clause = ruleAt(text, start);
    const item = clause && itemAt(text, clause, start);
    if (!item) throw new Error("Put the cursor in a rule's body, or select part of it.");
    selected = item;
  }
  // A whole rule (or a head with its body): evaluate the body.
  const whole = splitRule(`${selected.replace(/\.\s*$/, "")}.`);
  let items: string[];
  if (/(<-|:-)/.test(selected) && whole) items = whole.body;
  else {
    const body = selected.replace(/^(<-|:-)\s*/, "").replace(/[,.\s]+$/, "").replace(/^[,\s]+/, "");
    items = splitRule(`probe__ <- ${body}.`)?.body ?? [];
  }
  if (!items.some((i) => /^[a-z][A-Za-z0-9_]*\s*\(/.test(i) || /^#[A-Z]+\s*\(/.test(i))) {
    throw new Error("Select at least one atom, e.g. price(X, Y, P): a condition alone has nothing to match.");
  }
  const taken = new Set(predicateDefinitions(text).map((d) => d.name));
  let name = "selection";
  for (let n = 2; taken.has(name); n++) name = `selection_${n}`;
  const columns = variables(items.join(", "));
  return { name, columns, rule: `${name}(${columns.length ? columns.join(", ") : "1"}) <- ${items.join(", ")}.`, items };
}
