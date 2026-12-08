// Runs the Vadalog language features (go to definition) in a real VS Code, without any account.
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
