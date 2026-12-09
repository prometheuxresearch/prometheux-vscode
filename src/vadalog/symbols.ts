// Where predicates are defined in a Vadalog text: rule heads, facts and
// @bind/@qbind sources. A tolerant scan, not a parse, so it also works on a
// file that is half typed. No `vscode` import (unit-tested on its own).

export type DefinitionKind = "rule" | "fact" | "bind";

export interface Definition {
  name: string;
  kind: DefinitionKind;
  /** Offset of the predicate name. */
  start: number;
  /** The whole clause, for the peek preview: from its first character to its '.' (or the text's end). */
  clauseStart: number;
  clauseEnd: number;
}

const QUOTES = new Set(['"', "'", "`"]);
const BIND = /^@\s*(?:bind|qbind)\s*\(\s*"([a-z][A-Za-z0-9_]*)"/;

function isIdentStart(c: string | undefined): boolean {
  return c !== undefined && c >= "a" && c <= "z";
}

function isIdent(c: string | undefined): boolean {
  return c !== undefined && /[A-Za-z0-9_]/.test(c);
}

/** A clause ends at a '.' outside brackets and quotes followed by whitespace, a comment or the end. */
function endsClause(text: string, i: number): boolean {
  const next = text[i + 1];
  return next === undefined || next === "%" || /\s/.test(next);
}

function endsLine(text: string, i: number): boolean {
  const rest = /^[ \t]*(?:%.*)?(?:\r?\n|$)/.exec(text.slice(i + 1, i + 200));
  return rest !== null;
}

/** The heads' atoms of a rule or fact clause: `name(` at bracket depth 0 before `<-` / `:-`. */
function headAtoms(text: string, from: number, to: number): { name: string; start: number }[] {
  const atoms: { name: string; start: number }[] = [];
  let depth = 0;
  let quote: string | undefined;
  for (let i = from; i < to; i++) {
    const c = text[i];
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = undefined;
      continue;
    }
    if (QUOTES.has(c)) quote = c;
    else if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") depth = Math.max(0, depth - 1);
    else if (depth === 0 && (text.startsWith("<-", i) || text.startsWith(":-", i))) break;
    else if (depth === 0 && isIdentStart(c) && !isIdent(text[i - 1]) && text[i - 1] !== "#") {
      let j = i;
      while (isIdent(text[j])) j++;
      let k = j;
      while (text[k] === " " || text[k] === "\t") k++;
      if (text[k] === "(") atoms.push({ name: text.slice(i, j), start: i });
      i = j - 1;
    }
  }
  return atoms;
}

function clauseDefinitions(text: string, start: number, end: number, out: Definition[]): void {
  const clause = text.slice(start, end);
  if (clause.startsWith("@")) {
    const bind = BIND.exec(clause);
    if (bind) {
      out.push({ name: bind[1], kind: "bind", start: start + clause.indexOf(`"${bind[1]}"`) + 1, clauseStart: start, clauseEnd: end });
    }
    return;
  }
  const isRule = /<-|:-/.test(clause);
  for (const atom of headAtoms(text, start, end)) {
    out.push({ name: atom.name, kind: isRule ? "rule" : "fact", start: atom.start, clauseStart: start, clauseEnd: end });
  }
}

/** Every predicate definition in `text`, in order. */
export function predicateDefinitions(text: string): Definition[] {
  const out: Definition[] = [];
  let depth = 0;
  let quote: string | undefined;
  let clauseStart = -1;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = undefined;
      continue;
    }
    if (c === "%") {
      while (i < text.length && text[i] !== "\n") i++;
      continue;
    }
    if (clauseStart < 0) {
      if (/\s/.test(c)) continue;
      clauseStart = i;
    }
    if (QUOTES.has(c)) quote = c;
    else if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") depth = Math.max(0, depth - 1);
    else if (c === "." && ((depth === 0 && endsClause(text, i)) || endsLine(text, i))) {
      // A '.' that ends a line also ends an unbalanced clause, so one missing
      // ')' doesn't hide every definition after it.
      clauseDefinitions(text, clauseStart, i + 1, out);
      clauseStart = -1;
      depth = 0;
    }
  }
  // The clause being typed, without its '.' yet.
  if (clauseStart >= 0) clauseDefinitions(text, clauseStart, text.length, out);
  return out;
}

/** Definitions of `name`: rules and facts first, then the binds that feed it. */
export function definitionsOf(text: string, name: string): Definition[] {
  const order: Record<DefinitionKind, number> = { rule: 0, fact: 1, bind: 2 };
  return predicateDefinitions(text)
    .filter((d) => d.name === name)
    .sort((a, b) => order[a.kind] - order[b.kind] || a.start - b.start);
}
