// Runs the local Vadalog check (vadalog-lite diagnostics) in a real VS Code, without any account.
// Needs vlite on PATH or VLITE_BIN.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { runTests } from "@vscode/test-electron";

const root = resolve(import.meta.dirname, "../..");
process.env.PROMETHEUX_HOME = mkdtempSync(join(tmpdir(), "px-home-"));
delete process.env.JARVISPY_URL;
delete process.env.PMTX_TOKEN;

const workspace = mkdtempSync(join(tmpdir(), "px-local-ws-"));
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

try {
  await runTests({
    extensionDevelopmentPath: root,
    extensionTestsPath: join(root, "test/integration/localCheckSuite.cjs"),
    launchArgs: [
      "--disable-extensions",
      "--disable-workspace-trust",
      `--user-data-dir=${mkdtempSync(join(tmpdir(), "px-vsc-"))}`,
      workspace,
    ],
  });
} catch {
  console.error("FAIL: local check integration tests failed");
  process.exitCode = 1;
}
