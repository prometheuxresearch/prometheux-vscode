// Unit tests for src/vadalog/localCheck.ts (bundled to out/unit/localCheck.cjs by `npm run test:unit`):
// the local check against the real vlite binary (VLITE_BIN, or `vlite` on PATH; skipped without one).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { test } from "node:test";

const { checkProgram, VliteUnavailable } = createRequire(import.meta.url)("../../out/unit/localCheck.cjs");

const BIN = process.env.VLITE_BIN || "vlite";
let available = true;
try {
  execFileSync(BIN, ["parse", "-"], { input: 'a(1). b(X) <- a(X). @output("b").' });
} catch {
  available = false;
}
const withVlite = { skip: available ? false : "vlite with `parse` is not installed" };

test("a valid program has no findings", withVlite, async () => {
  const text = 'e(1, 2).\nreach(X, Y) :- e(X, Y).\nreach(X, Z) <- reach(X, Y), e(Y, Z), ~blocked(Z).\nblocked(9).\n@output("reach").\n';
  assert.deepEqual(await checkProgram(BIN, text), []);
});

test("a syntax error is an error at vlite's line and column", withVlite, async () => {
  const [f, ...rest] = await checkProgram(BIN, "a(1).\nb(X) <- a(X\n");
  assert.equal(rest.length, 0);
  assert.equal(f.severity, "error");
  // Right after `a(X`, where the ')' is missing, not at the start of the next line.
  assert.deepEqual([f.line, f.col], [2, 12]);
  assert.match(f.message, /expected/);
});

test("arity and unbound variables are found without reading the bound file", withVlite, async () => {
  const text = [
    '@bind("e", "csv", "disk/nowhere", "e.csv").',
    "r(X, Y) <- e(X, Y).",
    "r(X) <- e(X, _).",
    "",
  ].join("\n");
  const [f] = await checkProgram(BIN, text);
  assert.equal(f.severity, "error");
  assert.equal(f.line, 3);
  assert.match(f.message, /used with 1 argument\(s\) here but 2 elsewhere/);
});

test("engine-only parts are info and the rest is still checked", withVlite, async () => {
  const text = [
    '@bind("pos", "iceberg", "cat.ns", "positions").',
    "s(A, B) <- SELECT a, b FROM t.",
    "r(X, Y) <- pos(X, Y), s(X, W).",
    '@model("r", "[\'a:int\']").',
    "",
  ].join("\n");
  const findings = await checkProgram(BIN, text);
  const info = findings.filter((f) => f.severity === "info").map((f) => f.line);
  assert.deepEqual(info, [1, 2]);
  const single = findings.find((f) => /W appears only once/.test(f.message));
  assert.equal(single?.severity, "warning");
  assert.equal(single?.line, 3);
  assert.equal(single?.col, 28, "points at W, not the whole rule");
  assert.ok(!findings.some((f) => /@model/.test(f.message)), "descriptive annotations are not reported");
});

test("an unknown function is reported and stops the deeper check", withVlite, async () => {
  const findings = await checkProgram(BIN, "d(D) <- a(X), D = as_date(X).\na(1).\n");
  assert.equal(findings.length, 1);
  assert.equal(findings[0].unknownFunction, "as_date");
  assert.equal(findings[0].line, 1);
});

test("a variable warning points at the variable, also on a later line of the rule", withVlite, async () => {
  const text = "a(1).\nr(X, Y) <- a(X),\n    Total = 1.\n";
  const findings = await checkProgram(BIN, text);
  const unbound = findings.find((f) => /Y in the head of r/.test(f.message));
  assert.deepEqual([unbound?.line, unbound?.col], [2, 6]);
  const single = findings.find((f) => /Total appears only once/.test(f.message));
  assert.deepEqual([single?.line, single?.col], [3, 5]);
});

test("runtime parameters without @param are not errors", withVlite, async () => {
  assert.deepEqual(await checkProgram(BIN, "a(1). a(5).\nbig(X) <- a(X), X > ${min}.\n"), []);
});

test("a missing binary is VliteUnavailable", async () => {
  await assert.rejects(checkProgram("/nonexistent/vlite", "a(1)."), VliteUnavailable);
});

test("checked with the files it uses: their predicates are known, and only this file's findings count", withVlite, async () => {
  const text = 'fastest(X, Y, H) <- #ASP(link), X != Y.\n@output("fastest").\n';
  const alone = await checkProgram(BIN, text);
  assert.match(alone[0]?.message ?? "", /link is not defined/);
  // With rail.vada's lines appended (as the editor assembles them), no error; a mistake there is not this file's.
  const withRail = async () => `${text}\n\nlink("A", "B", 1.0).\nbroken(X) <- link(X).\n`;
  assert.deepEqual(await checkProgram(BIN, text, undefined, withRail), []);
});
