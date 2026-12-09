// Unit tests for src/run/runTarget.ts (bundled to out/unit/runTarget.cjs by `npm run test:unit`).
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const { targetFor, folderRules, WORKSPACE_RULE } = createRequire(import.meta.url)("../../out/unit/runTarget.cjs");

test("no rule: the default", () => {
  assert.deepEqual(targetFor("good/report.vada", {}, "platform"), { target: "platform" });
});

test("folder globs, the longest wins, an exact path beats any glob", () => {
  const rules = { "**": "platform", "broken/**": "local", "good/**": "local", "good/report.vada": "platform", "good/*_only.vada": "platform" };
  assert.deepEqual(targetFor("broken/arity.vada", rules, "platform"), { target: "local", rule: "broken/**" });
  assert.deepEqual(targetFor("good/org.vada", rules, "platform"), { target: "local", rule: "good/**" });
  assert.deepEqual(targetFor("good/report.vada", rules, "local"), { target: "platform", rule: "good/report.vada" });
  assert.deepEqual(targetFor("good/engine_only.vada", rules, "local"), { target: "platform", rule: "good/*_only.vada" });
  assert.deepEqual(targetFor("top.vada", rules, "local"), { target: "platform", rule: "**" });
});

test("a folder written with a trailing slash covers its subfolders; * stays in one folder", () => {
  assert.equal(targetFor("a/b/c.vada", { "a/": "local" }, "platform").target, "local");
  assert.equal(targetFor("a/b/c.vada", { "a/*.vada": "local" }, "platform").target, "platform");
  assert.equal(targetFor("a/x.vada", { "a/*.vada": "local" }, "platform").target, "local");
});

test("unknown targets are ignored", () => {
  assert.deepEqual(targetFor("x.vada", { "**": "cloud" }, "local"), { target: "local" });
});

test("folderRules: every enclosing folder, innermost first; the workspace rule covers everything", () => {
  assert.deepEqual(folderRules("good/sub/report.vada"), ["good/sub/**", "good/**"]);
  assert.deepEqual(folderRules("report.vada"), []);
  assert.equal(targetFor("deep/er/x.vada", { [WORKSPACE_RULE]: "local" }, "platform").target, "local");
  assert.equal(targetFor("x.vada", { [WORKSPACE_RULE]: "local" }, "platform").target, "local");
});
