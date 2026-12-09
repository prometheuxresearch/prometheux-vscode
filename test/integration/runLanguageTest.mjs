// Runs the Vadalog language features (go to definition, the local vlite check) in a real VS Code,
// without any account. The local check needs vlite on PATH or VLITE_BIN.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runTests } from "@vscode/test-electron";

const root = resolve(import.meta.dirname, "../..");
process.env.PROMETHEUX_HOME = mkdtempSync(join(tmpdir(), "px-home-"));
delete process.env.JARVISPY_URL;
delete process.env.PMTX_TOKEN;

const workspace = mkdtempSync(join(tmpdir(), "px-lang-ws-"));
mkdirSync(join(workspace, "concepts"));
writeFileSync(
  join(workspace, "main.vada"),
  [
    '@bind("edge", "csv", "disk", "edges.csv").',
    "reach(X, Y) <- edge(X, Y).",
    "reach(X, Z) <- reach(X, Y), edge(Y, Z).",
    "big(X) <- reach(X, _), high_value(X), D = math:abs(X).",
    '@output("reach").',
    "",
  ].join("\n"),
);
writeFileSync(join(workspace, "concepts", "high_value.vada"), "% upstream concept\nhigh_value(X) <- account(X, B), B > 1000.\n");
writeFileSync(join(workspace, "good.vada"), 'e(1, 2).\nreach(X, Y) :- e(X, Y).\n@output("reach").\n');
writeFileSync(
  join(workspace, "bad.vada"),
  [
    '@bind("pos", "iceberg", "cat.ns", "positions").',
    "r(X, Y) <- pos(X, Y).",
    "r(X) <- pos(X, _).",
    '@output("r").',
    "",
  ].join("\n"),
);
// Local run: uses high_value from concepts/ (which reads account facts from data.vada), and a runtime parameter.
writeFileSync(join(workspace, "data.vada"), "account(1, 500). account(2, 5000). account(3, 9000).\n");
writeFileSync(
  join(workspace, "local_run.vada"),
  'rich(X, B) <- high_value(X), account(X, B), B > ${floor}.\n@output("rich").\n',
);
// Why is this empty: account (data.vada) has rows, the filter removes them all.
writeFileSync(join(workspace, "empty_case.vada"), 'huge(X) <- account(X, B), B > 100000.\n@output("huge").\n');
// A graph function over a predicate another file defines.
writeFileSync(join(workspace, "edges.vada"), "e2(1, 2, 1.0). e2(2, 3, 1.0).\n");
writeFileSync(join(workspace, "graph_user.vada"), 'far(X, Y, H) <- #ASP(e2), X != Y.\n@output("far").\n');
// Evaluate selection.
writeFileSync(join(workspace, "evaluate.vada"), 'e(1, 2). e(2, 3).\nreach(X, Y) <- e(X, Y).\nreach(X, Z) <- reach(X, Y), e(Y, Z).\n@output("reach").\n');
// Quick fixes: one mistake each.
writeFileSync(join(workspace, "fix_single.vada"), "e(1, 2).\nlead(E) <- e(E, Boss).\n");
writeFileSync(join(workspace, "fix_typo.vada"), 'e(1, 2).\nreach(X, Y) <- e(X, Y).\nchain(X) <- reahc(X, _). % reahc is a typo\n@output("chain").\n');
writeFileSync(join(workspace, "fix_fn.vada"), 'e("a", 1).\nshout(U) <- e(X, _), U = to_uper(X).\n');
writeFileSync(join(workspace, "fix_annotation.vada"), 'e(1, 2).\nr(X) <- e(X, _).\n@ouptut("r").\n');
// Uses high_value from concepts/ and an undefined predicate.
writeFileSync(join(workspace, "uses_other.vada"), 'vip(X) <- high_value(X), missing(X).\n@output("vip").\n');

try {
  await runTests({
    extensionDevelopmentPath: root,
    extensionTestsPath: join(root, "test/integration/languageSuite.cjs"),
    launchArgs: [
      "--disable-extensions",
      "--disable-workspace-trust",
      `--user-data-dir=${mkdtempSync(join(tmpdir(), "px-vsc-"))}`,
      workspace,
    ],
  });
} catch {
  console.error("FAIL: language integration tests failed");
  process.exitCode = 1;
}
