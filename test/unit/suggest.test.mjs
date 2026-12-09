// Unit tests for src/vadalog/suggest.ts (bundled to out/unit/suggest.cjs by `npm run test:unit`).
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const { distance, closest, codeOccurrences } = createRequire(import.meta.url)("../../out/unit/suggest.cjs");

test("distance counts a swap as one edit", () => {
  assert.equal(distance("reprots_to", "reports_to"), 1);
  assert.equal(distance("to_uper", "to_upper"), 1);
  assert.equal(distance("ouptut", "output"), 1);
  assert.equal(distance("abc", "xyz"), 3);
});

test("closest: near names first, nothing for far ones", () => {
  assert.deepEqual(closest("reprots_to", ["reports_to", "reach", "report"]), ["reports_to"]);
  assert.deepEqual(closest("to_uper", ["to_upper", "to_lower", "strip"]), ["to_upper"]);
  assert.deepEqual(closest("ouptut", ["output", "post", "bind"]), ["output"]);
  assert.deepEqual(closest("zzz", ["reach", "flight"]), []);
  assert.deepEqual(closest("e", ["e", "f"]), ["f"], "never the name itself");
});

test("codeOccurrences: whole words in code and strings, not in comments", () => {
  const text = '% reprots_to is a typo\nchain(E, M) <- reprots_to(E, M).\n@output("reprots_to"). % reprots_to again\nreprots_toX(1).';
  assert.deepEqual(codeOccurrences(text, "reprots_to"), [[1, 15], [2, 9]]);
});
