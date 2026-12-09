// Unit tests for src/run/expectations.ts (bundled to out/unit/expectations.cjs by `npm run test:unit`).
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const x = createRequire(import.meta.url)("../../out/unit/expectations.cjs");

test("pin, read back sorted, compare, re-pin, remove", () => {
  const dir = mkdtempSync(join(tmpdir(), "px-expect-"));
  const vada = join(dir, "report.vada");
  writeFileSync(vada, "r(1).\n");
  assert.equal(x.expectationsPath(vada), join(dir, "report.expected.json"));
  assert.equal(x.vadaPathOf(join(dir, "report.expected.json")), vada);

  const when = new Date("2026-12-09T12:00:00Z");
  x.writeExpectation(vada, "reach", ["X", "Y"], [[2, 3], [1, 2]], when);
  const file = x.readExpectations(vada);
  assert.deepEqual(file.predicates.reach, { columns: ["X", "Y"], rows: [[1, 2], [2, 3]], pinnedAt: "2026-12-09T12:00:00.000Z" });

  const same = x.verdict(file.predicates.reach, [[2, 3], [1, 2]]);
  assert.deepEqual([same.ok, same.label], [true, "as expected"]);
  const changed = x.verdict(file.predicates.reach, [[1, 2], [3, 4], [5, 6]]);
  assert.deepEqual([changed.ok, changed.label], [false, "+2 −1 vs expected"]);
  assert.deepEqual(changed.diff.removed, [[2, 3]]);

  x.writeExpectation(vada, "other", ["A"], [["z"]], when);
  assert.deepEqual(Object.keys(x.readExpectations(vada).predicates), ["other", "reach"]);
  x.writeExpectation(vada, "other", ["A"], undefined);
  x.writeExpectation(vada, "reach", ["X", "Y"], undefined);
  assert.ok(!existsSync(x.expectationsPath(vada)), "the file goes when nothing is pinned");
});

test("rowsText: header then one row per line, sorted", () => {
  assert.equal(x.rowsText(["X"], [["b"], ["a"]]), 'X\n["a"]\n["b"]\n');
});
