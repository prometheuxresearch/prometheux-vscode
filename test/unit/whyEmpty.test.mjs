// Unit tests for src/run/whyEmpty.ts (bundled to out/unit/whyEmpty.cjs by `npm run test:unit`).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const { whyEmpty, splitRule } = require("../../out/unit/whyEmpty.cjs");
const { assemble } = require("../../out/unit/localRun.cjs");
const { predicateDefinitions } = require("../../out/unit/symbols.cjs");

const BIN = process.env.VLITE_BIN || "vlite";
let available = true;
try {
  execFileSync(BIN, ["parse", "-"], { input: 'a(1). b(X) <- a(X). @output("b").' });
} catch {
  available = false;
}
const withVlite = { skip: available ? false : "vlite with `parse` is not installed" };

test("splitRule: head and top-level body items", () => {
  assert.deepEqual(splitRule('r(X, N) :- a(X, "x, y"), b(X, [1, 2]), N = msum(X, <X>), X > 0.5.'), {
    head: "r(X, N)",
    body: ['a(X, "x, y")', "b(X, [1, 2])", "N = msum(X, <X>)", "X > 0.5"],
  });
  assert.deepEqual(splitRule("s(A) <- SELECT a, b FROM t.").body, ["SELECT a, b FROM t"]);
});

test("a join that drops to zero: counts per step, the atom alone is fine", withVlite, async () => {
  const program = "a(1). a(2). b(3).\nr(X) <- a(X), b(X).\n@output(\"r\").\n";
  const why = await whyEmpty(BIN, program, "r");
  assert.equal(why.rows, undefined);
  assert.deepEqual(why.rules[0].steps.map((s) => [s.text, s.count, s.alone]), [
    ["a(X)", 2, 2],
    ["b(X)", 0, 1],
  ]);
  assert.equal(why.rules[0].line, 2);
});

test("an empty predicate is followed down: the typo'd reprots_to is defined nowhere", withVlite, async () => {
  const program = "e(1, 2).\nchain(E, M) <- reprots_to(E, M).\nnamed(E) <- e(E, _), chain(E, _).\n@output(\"named\").\n";
  const why = await whyEmpty(BIN, program, "named");
  const step = why.rules[0].steps[1];
  assert.deepEqual([step.text, step.count, step.alone], ["chain(E, _)", 0, 0]);
  assert.equal(step.empty.predicate, "chain");
  assert.equal(step.empty.rules[0].steps[0].empty.undefined, true);
});

test("a predicate with rows says so", withVlite, async () => {
  assert.equal((await whyEmpty(BIN, "a(1).\nr(X) <- a(X).\n", "r")).rows, 1);
});

test("ownership: a filter step that removes everything", withVlite, async () => {
  const ROOT = new URL("../../samples/editor-tour/ownership/", import.meta.url).pathname;
  const files = readdirSync(ROOT).map((f) => ({ label: f, path: join(ROOT, f), text: readFileSync(join(ROOT, f), "utf8") }));
  const entry = files.find((f) => f.label === "flows.vada");
  const assembly = await assemble(BIN, entry, async (n) => files.filter((f) => f !== entry && predicateDefinitions(f.text).some((d) => d.name === n)));
  const why = await whyEmpty(BIN, assembly.program, "internal_total", { min_amount: "999999999.0" });
  const sum = why.rules[0].steps[0];
  assert.equal(sum.text, "internal_sum(P, Sum)");
  assert.equal(sum.count, 0);
  const transfer = sum.empty.rules[0].steps[0].empty.rules[0].steps;
  const last = transfer.at(-1);
  assert.equal(last.text, "A >= ${min_amount}");
  assert.equal(last.count, 0);
  assert.ok(transfer.at(-2).count > 0, JSON.stringify(transfer));
});
