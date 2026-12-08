// Vadalog language features, run inside the VS Code extension host (see runLanguageTest.mjs).
const assert = require("node:assert");
const vscode = require("vscode");
const Mocha = require("mocha");

function tests() {
  const uri = (name) => vscode.Uri.joinPath(vscode.workspace.workspaceFolders[0].uri, ...name.split("/"));
  let main;

  /** Go to Definition at the first occurrence of `needle` on `line` (0-based), as VS Code would run it. */
  async function definitions(line, needle) {
    const character = main.lineAt(line).text.indexOf(needle) + 1;
    const links = await vscode.commands.executeCommand("vscode.executeDefinitionProvider", main.uri, new vscode.Position(line, character));
    return (links ?? []).map((l) => ({
      file: vscode.workspace.asRelativePath(l.targetUri ?? l.uri),
      line: (l.targetSelectionRange ?? l.range).start.line,
    }));
  }

  suiteSetup(async () => {
    await vscode.extensions.getExtension("prometheux.prometheux").activate();
    main = await vscode.workspace.openTextDocument(uri("main.vada"));
    await vscode.window.showTextDocument(main);
  });

  test("a body atom goes to the rules that define it", async () => {
    assert.deepStrictEqual(await definitions(3, "reach"), [
      { file: "main.vada", line: 1 },
      { file: "main.vada", line: 2 },
    ]);
  });

  test("an input predicate goes to its @bind, also from inside @output's string", async () => {
    assert.deepStrictEqual(await definitions(1, "edge"), [{ file: "main.vada", line: 0 }]);
    assert.strictEqual((await definitions(4, "reach")).length, 2);
  });

  test("a predicate defined in another file opens that file", async () => {
    assert.deepStrictEqual(await definitions(3, "high_value"), [{ file: "concepts/high_value.vada", line: 1 }]);
  });

  test("variables and namespaces have no definition", async () => {
    assert.deepStrictEqual(await definitions(1, "X"), []);
    assert.deepStrictEqual(await definitions(3, "math"), []);
  });
}

exports.run = () => {
  const mocha = new Mocha({ ui: "tdd", timeout: 60_000, color: true });
  mocha.suite.emit("pre-require", global, "suite", mocha);
  suite("Vadalog language features", tests);
  return new Promise((resolve, reject) => {
    mocha.run((failures) => (failures ? reject(new Error(`${failures} test(s) failed`)) : resolve()));
  });
};
