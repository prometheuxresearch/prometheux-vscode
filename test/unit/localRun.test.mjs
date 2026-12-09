// Unit tests for src/run/localRun.ts (bundled to out/unit/localRun.cjs by `npm run test:unit`):
// assembling a workspace file with the files it uses, and running it on the real vlite.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const { assemble, runLocal, missingParams, LocalRunError } = require("../../out/unit/localRun.cjs");
const { predicateDefinitions } = require("../../out/unit/symbols.cjs");

const BIN = process.env.VLITE_BIN || "vlite";
let available = true;
try {
  execFileSync(BIN, ["parse", "-"], { input: 'a(1). b(X) <- a(X). @output("b").' });
} catch {
  available = false;
}
const withVlite = { skip: available ? false : "vlite with `parse` is not installed" };

// The editor tour as a workspace.
const ROOT = new URL("../../samples/editor-tour/", import.meta.url).pathname;
const tour = ["good", "broken"].flatMap((dir) =>
  readdirSync(join(ROOT, dir)).map((f) => ({ label: `${dir}/${f}`, path: join(ROOT, dir, f), text: readFileSync(join(ROOT, dir, f), "utf8") })),
);
const file = (label) => tour.find((f) => f.label === label);
const definers = async (name) => tour.filter((f) => predicateDefinitions(f.text).some((d) => d.name === name));

test("report.vada pulls in the files that define what it uses, and runs", withVlite, async () => {
  const entry = file("good/report.vada");
  const assembly = await assemble(BIN, entry, async (name) => (await definers(name)).filter((f) => f.label.startsWith("good/")));
  assert.deepEqual(assembly.included.sort(), ["good/org.vada", "good/payroll.vada", "good/people.vada"]);
  assert.deepEqual(assembly.undefined, []);
  // The bind to ../data is made absolute against people.vada's folder.
  assert.ok(assembly.program.includes(JSON.stringify(join(ROOT, "data"))), assembly.program);
  // payroll.vada's ${as_of} has no default: the editor asks for it.
  assert.deepEqual(missingParams(assembly.program), ["as_of"]);
  const run = await runLocal(BIN, assembly.program, 1000, undefined, { as_of: "2026-12-08" });
  assert.deepEqual(run.evaluation.resultSet.manager_report, [
    ["Ada", "Leadership", 6, 730000],
    ["Grace", "Engineering", 3, 330000],
    ["Alan", "Research", 1, 110000],
    ["Edsger", "Engineering", 1, 95000],
  ]);
  assert.deepEqual(run.evaluation.types.manager_report, ["STRING", "STRING", "INT", "INT"]);
  assert.deepEqual(Object.keys(run.evaluation.resultSet), ["manager_report"], "included files' @output are dropped");
});

test("output binds are not written; the rows come back instead", withVlite, async () => {
  const entry = {
    label: "w.vada",
    path: "/nonexistent/w.vada",
    text: 'e(1). e(2).\nr(X) <- e(X).\n@output("r").\n@bind("r", "csv", "disk/out", "r.csv").\n',
  };
  const assembly = await assemble(BIN, entry, async () => []);
  assert.ok(!/^@bind/m.test(assembly.program), assembly.program);
  const run = await runLocal(BIN, assembly.program, 1000);
  assert.deepEqual(run.evaluation.resultSet.r, [[1], [2]]);
});

test("row cap, truncated outputs and a program without @output", withVlite, async () => {
  const run = await runLocal(BIN, "n(1). n(2). n(3).\nm(X) <- n(X).\n", 2);
  assert.deepEqual(run.counts, { m: 3 });
  assert.deepEqual(run.truncated, ["m"]);
  assert.equal(run.evaluation.resultSet.m.length, 2);
});

test("a predicate defined nowhere is reported", withVlite, async () => {
  const assembly = await assemble(BIN, file("broken/typo_predicate.vada"), definers);
  assert.deepEqual(assembly.undefined, ["reprots_to"]);
  assert.deepEqual(assembly.included, ["good/people.vada"]);
});

test("a program error carries its position", withVlite, async () => {
  await assert.rejects(runLocal(BIN, 'a(1).\nb(X) <- a(X), X / 0 > 1.\n@output("b").\n', 10), (error) => {
    assert.ok(error instanceof LocalRunError);
    assert.match(error.message, /division by zero/);
    return true;
  });
});
