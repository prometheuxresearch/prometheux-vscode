// Local check integration suite, runs inside the VS Code extension host (see runLocalCheckTest.mjs).
const assert = require("node:assert");
const vscode = require("vscode");
const Mocha = require("mocha");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(check, what, timeout = 15_000) {
  const until = Date.now() + timeout;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > until) throw new Error(`Timed out waiting for ${what}`);
    await sleep(100);
  }
}

function tests() {
  const uri = (name) => vscode.Uri.joinPath(vscode.workspace.workspaceFolders[0].uri, name);
  const local = (u) => vscode.languages.getDiagnostics(u).filter((d) => d.source === "vadalog-lite");

  suiteSetup(async () => {
    if (process.env.VLITE_BIN) {
      await vscode.workspace.getConfiguration("prometheux.localCheck").update("vlitePath", process.env.VLITE_BIN, true);
    }
    await vscode.extensions.getExtension("prometheux.prometheux").activate();
  });

  test("a valid file has no local diagnostics", async () => {
    const document = await vscode.workspace.openTextDocument(uri("good.vada"));
    await vscode.window.showTextDocument(document);
    await sleep(1500);
    assert.deepStrictEqual(local(document.uri), []);
  });

  test("an arity error shows while the connector is information", async () => {
    const document = await vscode.workspace.openTextDocument(uri("bad.vada"));
    await vscode.window.showTextDocument(document);
    const diagnostics = await waitFor(() => (local(document.uri).length >= 2 ? local(document.uri) : undefined), "diagnostics");
    const error = diagnostics.find((d) => d.severity === vscode.DiagnosticSeverity.Error);
    assert.ok(error, JSON.stringify(diagnostics));
    assert.strictEqual(error.range.start.line, 2);
    assert.match(error.message, /used with 1 argument/);
    const info = diagnostics.find((d) => d.severity === vscode.DiagnosticSeverity.Information);
    assert.strictEqual(info.range.start.line, 0);
  });

  test("typing updates the diagnostics", async () => {
    const document = await vscode.workspace.openTextDocument(uri("good.vada"));
    const editor = await vscode.window.showTextDocument(document);
    await editor.edit((edit) => edit.insert(new vscode.Position(1, 0), "broken(X <- e(X, _).\n"));
    const [error] = await waitFor(() => (local(document.uri).length ? local(document.uri) : undefined), "an error after typing");
    assert.strictEqual(error.severity, vscode.DiagnosticSeverity.Error);
    assert.strictEqual(error.range.start.line, 1);
    await vscode.commands.executeCommand("undo");
    await waitFor(() => local(document.uri).length === 0, "the error to clear after undo");
  });

  test("an unknown function is a warning, an engine function information", async () => {
    const document = await vscode.workspace.openTextDocument({
      language: "vadalog",
      content: "a(1).\nd(D) <- a(X), D = as_date(X).\nf(D) <- a(X), D = frobnicate(X).\n",
    });
    const diagnostics = await waitFor(() => (local(document.uri).length >= 2 ? local(document.uri) : undefined), "diagnostics");
    const [engine, unknown] = [1, 2].map((line) => diagnostics.find((d) => d.range.start.line === line));
    assert.strictEqual(engine.severity, vscode.DiagnosticSeverity.Information);
    assert.match(engine.message, /as_date runs on the Prometheux engine only/);
    assert.strictEqual(unknown.severity, vscode.DiagnosticSeverity.Warning);
    assert.strictEqual(unknown.message, "Unknown function frobnicate");
  });
}

exports.run = () => {
  const mocha = new Mocha({ ui: "tdd", timeout: 60_000, color: true });
  mocha.suite.emit("pre-require", global, "suite", mocha);
  suite("Local Vadalog check", tests);
  return new Promise((resolve, reject) => {
    mocha.run((failures) => (failures ? reject(new Error(`${failures} test(s) failed`)) : resolve()));
  });
};
