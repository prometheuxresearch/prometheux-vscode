// Unit tests for src/run/liveDiff.ts (bundled to out/unit/liveDiff.cjs by `npm run test:unit`).
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const { diffRows, diffLabel } = createRequire(import.meta.url)("../../out/unit/liveDiff.cjs");

test("added and removed rows, and their label", () => {
  const diff = diffRows([[1, "a"], [2, "b"]], [[2, "b"], [3, "c"], [4, "d"]]);
  assert.deepEqual(diff.added, [[3, "c"], [4, "d"]]);
  assert.deepEqual(diff.removed, [[1, "a"]]);
  assert.equal(diffLabel(diff, 2, 3), "+2 −1");
  assert.equal(diffLabel(diffRows([[1]], [[1]]), 1, 1), "");
});

test("rows cut at the cap: only the counts are compared", () => {
  assert.equal(diffLabel(diffRows([[1]], [[2]], false), 1000, 1200), "+200");
  assert.equal(diffLabel(diffRows([[1]], [[2]], false), 1200, 1000), "−200");
});
