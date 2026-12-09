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
const tour = ["good", "broken", "ownership", "network"].flatMap((dir) =>
  readdirSync(join(ROOT, dir)).filter((f) => f.endsWith(".vada")).map((f) => ({ label: `${dir}/${f}`, path: join(ROOT, dir, f), text: readFileSync(join(ROOT, dir, f), "utf8") })),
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

const { factLiteral, sourceOf, explainLocal } = require("../../out/unit/localRun.cjs");

test("factLiteral writes a row as a fact; labelled nulls can't be", () => {
  assert.equal(factLiteral("p", ["a \"b\"", 2, 2, true, [1, "x"]], ["STRING", "INT", "DOUBLE", "BOOLEAN", "LIST"]), 'p("a \\"b\\"", 2, 2.0, #T, [1, "x"])');
  assert.equal(factLiteral("p", [{ labelled_null: 3 }]), undefined);
});

test("why is Ada's row here: each step points at its own file and line", withVlite, async () => {
  const good = async (name) => (await definers(name)).filter((f) => f.label.startsWith("good/"));
  const assembly = await assemble(BIN, file("good/report.vada"), good);
  const lineOf = (label, needle) => file(label).text.split("\n").findIndex((l) => l.includes(needle)) + 1;
  const tree = await explainLocal(BIN, assembly.program, 'manager_report("Ada", "Leadership", 6, 730000)', { as_of: "1" });
  const at = (node) => {
    const s = node.rule && sourceOf(assembly.sources, node.rule.line);
    return s && `${s.label}:${s.line}`;
  };
  assert.equal(tree.kind, "rule");
  assert.equal(at(tree), `good/report.vada:${lineOf("good/report.vada", "manager_report(Name")}`);
  const step = (pred) => tree.children.find((c) => c.predicate === pred);
  assert.equal(step("employee").kind, "input");
  assert.equal(step("works_in").kind, "fact");
  assert.equal(step("team_size").kind, "aggregate");
  assert.equal(at(step("team_size")), `good/org.vada:${lineOf("good/org.vada", "team_size(M, N) <-")}`);
  assert.equal(at(step("payroll_under")), `good/payroll.vada:${lineOf("good/payroll.vada", "payroll_under(M, Total) :-")}`);
  await assert.rejects(explainLocal(BIN, assembly.program, 'manager_report("Nobody", "x", 1, 1)', { as_of: "1" }), /not derived/);
});

test("rows of a program without @output can be explained too", withVlite, async () => {
  const tree = await explainLocal(BIN, "e(1, 2). e(2, 3).\nreach(X, Y) <- e(X, Y).\nreach(X, Z) <- reach(X, Y), e(Y, Z).\n", "reach(1, 3)");
  assert.equal(tree.kind, "rule");
  assert.equal(tree.rule.line, 3);
});

test("ownership: the risk report, and a control chain unfolded through an aggregate", withVlite, async () => {
  const inOwnership = async (name) => (await definers(name)).filter((f) => f.label.startsWith("ownership/"));
  const assembly = await assemble(BIN, file("ownership/risk.vada"), inOwnership);
  assert.deepEqual(assembly.included.sort(), ["ownership/control.vada", "ownership/inputs.vada"]);
  const run = await runLocal(BIN, assembly.program, 1000);
  const rows = run.evaluation.resultSet.risk_report;
  assert.equal(rows.length, 6);
  assert.deepEqual(rows[0], ["Gregory Ramos", "PA", 2, 15408930.9]);

  const tree = await explainLocal(BIN, assembly.program, factLiteral("risk_report", rows[0], run.evaluation.types.risk_report));
  const all = [];
  const walk = (n) => (all.push(n), n.children.forEach(walk));
  walk(tree);
  // C-0475 is controlled through C-0478: the company_share row behind it is in the tree.
  assert.ok(all.some((n) => n.fact === 'company_share("C-0478", "C-0475", 0.73)' && n.kind === "input"));
  assert.ok(all.some((n) => n.predicate === "total_share" && n.contributors_listed === true && n.children.length > 0));
  // money_out joins exposed with transfer: its 19 contributions are counted, not listed.
  const moneyOut = all.find((n) => n.predicate === "money_out");
  assert.equal(moneyOut.contributors_listed, false);
  assert.equal(moneyOut.contributions, 19);
});

test("network: the fastest London → Rome route, as the lines on it", withVlite, async () => {
  const assembly = await assemble(BIN, file("network/analysis.vada"), async (name) => (await definers(name)).filter((f) => f.label.startsWith("network/")));
  assert.deepEqual(assembly.included, ["network/rail.vada"]);
  const run = await runLocal(BIN, assembly.program, 1000);
  assert.deepEqual(
    run.evaluation.resultSet.on_route.map((r) => `${r[0]}→${r[1]}`).sort(),
    ["LON→PAR", "MIL→ROM", "PAR→ZRH", "ZRH→MIL"],
  );
});
