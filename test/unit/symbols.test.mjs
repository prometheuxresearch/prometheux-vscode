// Unit tests for src/vadalog/symbols.ts (bundled to out/unit/symbols.cjs by `npm run test:unit`):
// where predicates are defined, found by a tolerant scan.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const { predicateDefinitions, definitionsOf } = createRequire(import.meta.url)("../../out/unit/symbols.cjs");

const at = (text, d) => text.slice(d.start, d.start + d.name.length);
const kinds = (text) => predicateDefinitions(text).map((d) => `${d.kind}:${d.name}`);

test("rule heads, facts and binds", () => {
  const text = [
    "% edge(9, 9) in a comment is not a fact",
    '@bind("edge", "csv useHeaders=true", "disk", "edges.csv").',
    "e(1, 2). e(2, 3).",
    "reach(X, Y) <- edge(X, Y).",
    "reach(X, Z) :- reach(X, Y), e(Y, Z).",
    '@output("reach").',
  ].join("\n");
  assert.deepEqual(kinds(text), ["bind:edge", "fact:e", "fact:e", "rule:reach", "rule:reach"]);
  for (const d of predicateDefinitions(text)) assert.equal(at(text, d), d.name);
});

test("only head atoms define: body atoms, functions and graph inputs don't", () => {
  const text = 'r(X, N) <- s(X), N = mcount(X), t(X) <- #TC(edge).\nok(D) <- s(D), D = math:abs(-1).';
  assert.deepEqual(kinds(text), ["rule:r", "rule:ok"]);
});

test("several heads, strings, decimals and SQL dots do not end the clause", () => {
  const text = [
    'a(X), b(X) <- c(X), X > 0.5, Y = "it. ends here?".',
    "s(A) <- SELECT t.a FROM t WHERE t.v > 0.5.",
    "d(X) <- s(X).",
  ].join("\n");
  assert.deepEqual(kinds(text), ["rule:a", "rule:b", "rule:s", "rule:d"]);
});

test("the clause being typed and a broken one still count", () => {
  const text = "good(X) <- e(X).\nbroken(X <- e(X).\nnew_one(X) <- e(";
  assert.deepEqual(kinds(text), ["rule:good", "rule:broken", "rule:new_one"]);
});

test("definitionsOf: rules and facts before binds, and the whole clause for the preview", () => {
  const text = 'p(1).\n@bind("p", "csv", "disk", "p.csv").\np(X) <- q(X).\n';
  const defs = definitionsOf(text, "p");
  assert.deepEqual(defs.map((d) => d.kind), ["rule", "fact", "bind"]);
  assert.equal(text.slice(defs[0].clauseStart, defs[0].clauseEnd), "p(X) <- q(X).");
  assert.deepEqual(definitionsOf(text, "q"), []);
});
