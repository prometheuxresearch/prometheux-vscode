// Vadalog language features, run inside the VS Code extension host (see runLanguageTest.mjs).
const assert = require("node:assert");
const vscode = require("vscode");
const Mocha = require("mocha");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const uri = (name) => vscode.Uri.joinPath(vscode.workspace.workspaceFolders[0].uri, ...name.split("/"));

async function waitFor(check, what, timeout = 15_000) {
  const until = Date.now() + timeout;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > until) throw new Error(`Timed out waiting for ${what}`);
    await sleep(100);
  }
}

function definitionTests() {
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

function localCheckTests() {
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
    // Take the line out again (the undo command depends on focus, which recent VS Code versions move).
    await editor.edit((edit) => edit.delete(new vscode.Range(1, 0, 2, 0)));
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

  test("a graph function over another file's predicate is not an error", async () => {
    const document = await vscode.workspace.openTextDocument(uri("graph_user.vada"));
    await vscode.window.showTextDocument(document);
    await sleep(1500);
    assert.deepStrictEqual(local(document.uri).map((d) => d.message), []);
  });

  test("a predicate defined in another file is not reported as always empty", async () => {
    const document = await vscode.workspace.openTextDocument(uri("uses_other.vada"));
    await vscode.window.showTextDocument(document);
    const diagnostics = await waitFor(() => (local(document.uri).length ? local(document.uri) : undefined), "diagnostics");
    assert.deepStrictEqual(
      diagnostics.map((d) => d.message),
      ["missing has no facts and no rules, so it is always empty"],
    );
  });
}

function localRunTests() {
  let api;
  suiteSetup(async () => {
    api = await vscode.extensions.getExtension("prometheux.prometheux").activate();
  });

  test("Run Locally pulls in the defining files, asks for a parameter, shows the rows", async () => {
    const document = await vscode.workspace.openTextDocument(uri("local_run.vada"));
    await vscode.window.showTextDocument(document);
    // Answer the ${floor} prompt.
    const original = vscode.window.showInputBox;
    vscode.window.showInputBox = async (options) => (options.prompt.includes("${floor}") ? "6000" : undefined);
    try {
      await vscode.commands.executeCommand("prometheux.runLocally");
    } finally {
      vscode.window.showInputBox = original;
    }
    const shown = await waitFor(() => (api.results.current?.type === "tables" ? api.results.current : undefined), "results");
    assert.deepStrictEqual(shown.tables.map((t) => [t.name, t.rows]), [["rich", [[3, 9000]]]]);
    assert.match(shown.subtitle, /vadalog-lite \(local\)/);
    assert.match(shown.subtitle, /concepts\/high_value\.vada/);
    assert.match(shown.subtitle, /data\.vada/);
  });

  test("▶ Run follows a file's run target; the status bar picker writes the rule", async () => {
    const config = () => vscode.workspace.getConfiguration("prometheux");
    const document = await vscode.workspace.openTextDocument(uri("local_run.vada"));
    await vscode.window.showTextDocument(document);
    // Pick "Always run every file in the workspace locally".
    const originalPick = vscode.window.showQuickPick;
    vscode.window.showQuickPick = async (items) => items.find((i) => /every file in the workspace locally/.test(i.label));
    try {
      await vscode.commands.executeCommand("prometheux.chooseRunTarget");
    } finally {
      vscode.window.showQuickPick = originalPick;
    }
    assert.deepStrictEqual(config().get("run.targets"), { "**": "local" });

    await vscode.commands.executeCommand("prometheux.showResults"); // anything but tables, to see the new run
    const originalInput = vscode.window.showInputBox;
    vscode.window.showInputBox = async () => "100";
    try {
      await vscode.commands.executeCommand("prometheux.run");
    } finally {
      vscode.window.showInputBox = originalInput;
    }
    const shown = await waitFor(
      () => (api.results.current?.type === "tables" && /local/.test(api.results.current.subtitle) && api.results.current.tables[0]?.rows.length === 2 ? api.results.current : undefined),
      "a local run from ▶",
    );
    assert.deepStrictEqual(shown.tables[0].rows, [[2, 5000], [3, 9000]]);
    await config().update("run.targets", undefined, vscode.ConfigurationTarget.Workspace);
  });

  test("why is this row here: the tree links each step to its file", async () => {
    const document = await vscode.workspace.openTextDocument(uri("local_run.vada"));
    await vscode.window.showTextDocument(document);
    const originalInput = vscode.window.showInputBox;
    vscode.window.showInputBox = async () => "6000";
    try {
      await vscode.commands.executeCommand("prometheux.runLocally");
    } finally {
      vscode.window.showInputBox = originalInput;
    }
    const shown = await waitFor(
      () => (api.results.current?.type === "tables" && api.results.current.explainable && api.results.current.tables[0]?.rows.length === 1 ? api.results.current : undefined),
      "explainable results",
    );
    assert.deepStrictEqual(shown.tables[0].rows, [[3, 9000]]);
    // What the row's "?" button sends.
    await api.localRunner.explain("rich", 0);
    const tree = await waitFor(() => api.derivations.current, "a derivation tree");
    assert.strictEqual(tree.fact, "rich(3, 9000)");
    const items = (nodes) => nodes.map((n) => api.derivations.getTreeItem(n));
    const [root] = api.derivations.getChildren();
    assert.match(items([root])[0].description, /^rule · local_run\.vada:1$/);
    const children = items(api.derivations.getChildren(root));
    const highValue = children.find((i) => i.label === "high_value(3)");
    assert.match(highValue.description, /concepts\/high_value\.vada:2/);
    const opened = highValue.command.arguments[0];
    assert.match(opened.path, /concepts\/high_value\.vada$/);
    assert.ok(children.some((i) => /^account\(3, 9000\)$/.test(i.label) && /data\.vada:1/.test(i.description)));
  });

  test("why is this empty: from the editor command and from an empty table in Results", async () => {
    const document = await vscode.workspace.openTextDocument(uri("empty_case.vada"));
    await vscode.window.showTextDocument(document);
    await vscode.commands.executeCommand("prometheux.whyEmpty", "huge");
    let why = await waitFor(() => api.derivations.currentWhyEmpty, "a why-empty analysis");
    assert.deepStrictEqual(why.rules[0].steps.map((s) => [s.text, s.count]), [["account(X, B)", 3], ["B > 100000", 0]]);
    const [root] = api.derivations.getChildren();
    assert.strictEqual(api.derivations.getTreeItem(root).label, "huge has no rows");
    const [rule] = api.derivations.getChildren(root);
    assert.match(api.derivations.getTreeItem(rule).description, /empty_case\.vada:1 · never fires \(all 3 dropped by B > 100000\)$/);
    const steps = api.derivations.getChildren(rule).map((n) => api.derivations.getTreeItem(n));
    assert.strictEqual(steps[1].description, "0 rows so far · −3 here · ← nothing matches from here");
    // The 3 rows the filter dropped, each with its values.
    const droppedRows = api.derivations.getChildren(api.derivations.getChildren(rule)[1]).map((n) => api.derivations.getTreeItem(n));
    assert.deepStrictEqual(droppedRows.map((i) => [i.label, i.description]), [
      ["X = 1, B = 500", "dropped: B > 100000 fails (B = 500)"],
      ["X = 2, B = 5000", "dropped: B > 100000 fails (B = 5000)"],
      ["X = 3, B = 9000", "dropped: B > 100000 fails (B = 9000)"],
    ]);

    // The same from Results: run it, the table is empty, its link asks why.
    await vscode.commands.executeCommand("prometheux.runLocally");
    await waitFor(() => (api.results.current?.type === "tables" && api.results.current.title.endsWith("empty_case.vada") ? api.results.current : undefined), "results");
    assert.deepStrictEqual(api.results.current.tables.map((t) => [t.name, t.rows.length]), [["huge", 0]]);
    await api.localRunner.whyEmptyOfLast("huge");
    why = await waitFor(() => api.derivations.currentWhyEmpty, "a why-empty analysis from Results");
    assert.strictEqual(why.rules[0].steps[1].count, 0);

    // A predicate with rows: how they flow, and the rule's contribution.
    await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(uri("local_run.vada")));
    const originalInput = vscode.window.showInputBox;
    vscode.window.showInputBox = async () => "6000";
    try {
      await vscode.commands.executeCommand("prometheux.whyEmpty", "rich");
    } finally {
      vscode.window.showInputBox = originalInput;
    }
    why = await waitFor(() => (api.derivations.currentWhyEmpty?.predicate === "rich" ? api.derivations.currentWhyEmpty : undefined), "rows of rich");
    assert.strictEqual(why.rows, 1);
    const [top] = api.derivations.getChildren();
    assert.deepStrictEqual([api.derivations.getTreeItem(top).label, api.derivations.getTreeItem(top).description], ["rich has 1 row", "how each rule's rows flow"]);
    const [richRule] = api.derivations.getChildren(top);
    assert.match(api.derivations.getTreeItem(richRule).description, /local_run\.vada:1 · 1 of 2 kept · 1 dropped by B > \$\{floor\}$/);
    // A fact from the analysed program explains on click (as a negation's blocking fact does).
    await vscode.commands.executeCommand("prometheux.explainFact", "account(3, 9000)");
    const fact = await waitFor(() => (api.derivations.current?.fact === "account(3, 9000)" ? api.derivations.current : undefined), "the fact explained");
    assert.strictEqual(fact.kind, "fact");
  });

  test("a program error shows in the Results panel with its line", async () => {
    const document = await vscode.workspace.openTextDocument({ language: "vadalog", content: "a(1).\nb(X) <- a(X), Y = X / 0, Y > 1.\n@output(\"b\").\n" });
    await vscode.window.showTextDocument(document);
    await vscode.commands.executeCommand("prometheux.runLocally");
    const shown = await waitFor(() => (api.results.current?.type === "error" ? api.results.current : undefined), "an error");
    assert.match(shown.message, /line 2.*division by zero/);
  });
}

function liveTests() {
  let api;
  const lenses = async (document) =>
    ((await vscode.commands.executeCommand("vscode.executeCodeLensProvider", document.uri)) ?? [])
      .map((l) => l.command?.title ?? "")
      .filter((t) => t.includes("$(pulse)") || t.includes("Live results"));
  suiteSetup(async () => {
    api = await vscode.extensions.getExtension("prometheux.prometheux").activate();
  });

  test("each rule shows its rows live, and what an edit changed since saved", async () => {
    const document = await vscode.workspace.openTextDocument(uri("good.vada"));
    const editor = await vscode.window.showTextDocument(document);
    await waitFor(async () => (await lenses(document)).includes("$(pulse) reach · 1 row"), "the live lens");
    await editor.edit((e) => e.insert(new vscode.Position(0, 0), "e(2, 3).\n"));
    await waitFor(async () => (await lenses(document)).includes("$(pulse) reach · 2 rows · +1 since saved"), "the lens after an edit");
    // Click the lens: the rows, with the added one marked.
    await vscode.commands.executeCommand("prometheux.live.show", document.uri, "reach");
    const shown = await waitFor(() => (api.results.current?.type === "tables" && api.results.current.title.startsWith("reach") ? api.results.current : undefined), "live rows");
    const [table] = shown.tables;
    // What changed comes first.
    assert.deepStrictEqual(table.rows, [[2, 3], [1, 2]]);
    assert.deepStrictEqual(table.marks, ["added", null]);
    assert.strictEqual(table.note, "+1 since saved");
    await editor.edit((e) => e.delete(new vscode.Range(0, 0, 1, 0)));
    await waitFor(async () => (await lenses(document)).includes("$(pulse) reach · 1 row"), "the lens after taking the edit out");
  });

  test("'since saved' compares with the file on disk: saving clears it", async () => {
    const document = await vscode.workspace.openTextDocument(uri("good.vada"));
    const editor = await vscode.window.showTextDocument(document);
    const original = document.getText();
    await editor.edit((e) => e.insert(new vscode.Position(0, 0), "e(5, 6).\n"));
    await waitFor(async () => (await lenses(document)).includes("$(pulse) reach · 2 rows · +1 since saved"), "the diff while unsaved");
    await document.save();
    await waitFor(async () => (await lenses(document)).includes("$(pulse) reach · 2 rows"), "no diff once saved");
    // Put the file back as it was, saved.
    await editor.edit((e) => e.replace(new vscode.Range(0, 0, document.lineCount, 0), original));
    await document.save();
    await waitFor(async () => (await lenses(document)).includes("$(pulse) reach · 1 row"), "the original file");
  });

  test("hovering a predicate shows its live rows and what defines it", async () => {
    const document = await vscode.workspace.openTextDocument(uri("good.vada"));
    await vscode.window.showTextDocument(document);
    await waitFor(async () => (await lenses(document)).includes("$(pulse) reach · 1 row"), "live results");
    const hover = async (line, needle) => {
      const character = document.lineAt(line).text.indexOf(needle) + 1;
      const hovers = await vscode.commands.executeCommand("vscode.executeHoverProvider", document.uri, new vscode.Position(line, character));
      return hovers.flatMap((h) => h.contents.map((c) => (typeof c === "string" ? c : c.value))).join("\n");
    };
    // On the rule head: the rows, a link to all of them, and the rule.
    const reach = await hover(1, "reach");
    assert.match(reach, /\*\*reach\*\* · 1 row \*\(live\)\*/);
    assert.match(reach, /X  Y\n─  ─\n1  2/);
    assert.match(reach, /Show all rows/);
    assert.match(reach, /Defined by 1 rule: \[good\.vada:2\]/);
    // On a body atom whose predicate is facts.
    assert.match(await hover(1, "e(X"), /Defined by 1 fact from \[good\.vada:1\]/);
    // From inside @output("…").
    assert.match(await hover(2, "reach"), /\*\*reach\*\* · 1 row/);
    // Not in comments, nor in a plain string.
    const commented = await vscode.workspace.openTextDocument({ language: "vadalog", content: '% reach is in a comment\nx(1, "reach").\n' });
    const none = async (line, col) =>
      ((await vscode.commands.executeCommand("vscode.executeHoverProvider", commented.uri, new vscode.Position(line, col))) ?? [])
        .flatMap((h) => h.contents.map((c) => (typeof c === "string" ? c : c.value)))
        .filter((t) => t.includes("**reach**"));
    assert.deepStrictEqual(await none(0, 4), []);
    assert.deepStrictEqual(await none(1, 8), []);
  });

  test("pin a predicate's rows: ✓ while they match, ✗ with the diff when an edit changes them", async () => {
    const fs = require("node:fs");
    const document = await vscode.workspace.openTextDocument(uri("good.vada"));
    const editor = await vscode.window.showTextDocument(document);
    await waitFor(async () => (await lenses(document)).includes("$(pulse) reach · 1 row"), "live results");
    const titles = async () => ((await vscode.commands.executeCommand("vscode.executeCodeLensProvider", document.uri)) ?? []).map((l) => l.command?.title ?? "");
    assert.ok((await titles()).includes("$(pin) Expect these rows"));

    await vscode.commands.executeCommand("prometheux.expect.pin", document.uri, "reach");
    const pinned = uri("good.expected.json").fsPath;
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(pinned, "utf8")).predicates.reach.rows, [[1, 2]]);
    await waitFor(async () => (await titles()).includes("$(pulse) reach · 1 row · $(pass) as expected"), "✓ as expected");
    assert.deepStrictEqual(await api.expectations.check(document.uri), { reach: { outcome: "passed" } });

    // An edit (unsaved) that changes the rows: ✗, an Accept lens, the Test panel fails, the rows are marked.
    await editor.edit((e) => e.insert(new vscode.Position(0, 0), "e(2, 3).\n"));
    await waitFor(async () => (await titles()).includes("$(pulse) reach · 2 rows · +1 since saved · $(error) +1 vs expected"), "✗ after the edit");
    assert.ok((await titles()).includes("$(check) Accept these rows"));
    assert.deepStrictEqual(await api.expectations.check(document.uri), { reach: { outcome: "failed", message: "+1 vs expected" } });
    await vscode.commands.executeCommand("prometheux.live.show", document.uri, "reach");
    const shown = await waitFor(() => (api.results.current?.type === "tables" && api.results.current.tables[0]?.note?.includes("vs expected") ? api.results.current : undefined), "rows against expected");
    assert.deepStrictEqual(shown.tables[0].rows, [[2, 3], [1, 2]]);
    assert.deepStrictEqual(shown.tables[0].marks, ["added", null]);

    // Accept: the new rows become the expected ones.
    await vscode.commands.executeCommand("prometheux.expect.pin", document.uri, "reach");
    await waitFor(async () => (await titles()).includes("$(pulse) reach · 2 rows · +1 since saved · $(pass) as expected"), "✓ after accepting");

    // Clean up for the tests that follow.
    await editor.edit((e) => e.delete(new vscode.Range(0, 0, 1, 0)));
    fs.rmSync(pinned);
    await waitFor(async () => (await titles()).includes("$(pulse) reach · 1 row"), "back to the start");
  });

  test("editing a file updates the live results of a visible file that uses it", async () => {
    const user = await vscode.workspace.openTextDocument(uri("concepts/high_value.vada"));
    await vscode.window.showTextDocument(user, vscode.ViewColumn.One);
    const data = await vscode.workspace.openTextDocument(uri("data.vada"));
    const dataEditor = await vscode.window.showTextDocument(data, vscode.ViewColumn.Two);
    await waitFor(async () => (await lenses(user)).includes("$(pulse) high_value · 2 rows"), "high_value live");
    await dataEditor.edit((e) => e.insert(new vscode.Position(0, 0), "account(4, 7000).\n"));
    await waitFor(async () => (await lenses(user)).some((t) => t.startsWith("$(pulse) high_value · 3 rows")), "high_value after editing data.vada");
    await dataEditor.edit((e) => e.delete(new vscode.Range(0, 0, 1, 0)));
    await waitFor(async () => (await lenses(user)).some((t) => t.startsWith("$(pulse) high_value · 2 rows")), "high_value back");
    await vscode.commands.executeCommand("workbench.action.closeEditorsInOtherGroups");
  });

  test("the scratch console runs ad-hoc rules against the file, live", async () => {
    const base = await vscode.workspace.openTextDocument(uri("good.vada"));
    await vscode.window.showTextDocument(base);
    const scratch = await api.live.openScratch(base.uri);
    const editor = vscode.window.visibleTextEditors.find((e) => e.document === scratch);
    await editor.edit((e) => e.insert(new vscode.Position(scratch.lineCount - 1, 0), "starts(X) <- reach(X, _).\n"));
    const shown = await waitFor(
      () => (api.results.current?.type === "tables" && api.results.current.title.startsWith("scratch") ? api.results.current : undefined),
      "scratch results",
    );
    assert.deepStrictEqual(shown.tables.map((t) => [t.name, t.rows]), [["starts", [[1]]]]);
    await waitFor(async () => (await lenses(scratch)).includes("$(pulse) starts · 1 row"), "the scratch lens");
  });
}

function quickFixTests() {
  const local = (u) => vscode.languages.getDiagnostics(u).filter((d) => d.source === "vadalog-lite");
  async function fixAndCheck(file, line, title, expected) {
    const document = await vscode.workspace.openTextDocument(uri(file));
    await vscode.window.showTextDocument(document);
    const at = new vscode.Range(line, 0, line, document.lineAt(line).text.length);
    let actions = [];
    await waitFor(async () => {
      actions = (await vscode.commands.executeCommand("vscode.executeCodeActionProvider", document.uri, at)) ?? [];
      return actions.some((a) => a.title === title);
    }, `the action "${title}" in ${file}`);
    const action = actions.find((a) => a.title === title);
    assert.ok(await vscode.workspace.applyEdit(action.edit));
    assert.strictEqual(document.getText(), expected);
    return action;
  }

  test("a single-use variable becomes _ (the preferred fix)", async () => {
    const action = await fixAndCheck("fix_single.vada", 1, "Replace Boss with _", "e(1, 2).\nlead(E) <- e(E, _).\n");
    assert.strictEqual(action.isPreferred, true);
  });

  test("a misspelled predicate becomes the closest defined one, in code but not comments", async () => {
    await fixAndCheck("fix_typo.vada", 2, "Change reahc to reach", 'e(1, 2).\nreach(X, Y) <- e(X, Y).\nchain(X) <- reach(X, _). % reahc is a typo\n@output("chain").\n');
  });

  test("an unknown function becomes the closest built-in", async () => {
    await fixAndCheck("fix_fn.vada", 1, "Change to_uper to to_upper", 'e("a", 1).\nshout(U) <- e(X, _), U = to_upper(X).\n');
  });

  test("a misspelled annotation becomes the right one", async () => {
    await fixAndCheck("fix_annotation.vada", 2, "Change @ouptut to @output", 'e(1, 2).\nr(X) <- e(X, _).\n@output("r").\n');
  });

  test("a rule without @output gets one", async () => {
    // fix_single.vada's rule (fixed above) has no @output yet.
    await fixAndCheck("fix_single.vada", 1, 'Add @output("lead")', 'e(1, 2).\nlead(E) <- e(E, _).\n@output("lead").\n');
  });
}

function evaluateTests() {
  let api;
  suiteSetup(async () => {
    api = await vscode.extensions.getExtension("prometheux.prometheux").activate();
  });

  test("evaluate a selection: the rows of part of a body, explainable", async () => {
    const document = await vscode.workspace.openTextDocument(uri("evaluate.vada"));
    const editor = await vscode.window.showTextDocument(document);
    const text = document.getText();
    const pick = (s) => new vscode.Selection(document.positionAt(text.indexOf(s)), document.positionAt(text.indexOf(s) + s.length));
    editor.selection = pick("reach(X, Y), e(Y, Z)");
    // Offered on the lightbulb (Cmd+.).
    const actions = await vscode.commands.executeCommand("vscode.executeCodeActionProvider", document.uri, editor.selection);
    assert.ok(actions.some((a) => a.title === "Evaluate selection"));
    await vscode.commands.executeCommand("prometheux.evaluateSelection");
    const shown = await waitFor(() => (api.results.current?.title?.startsWith("selection") ? api.results.current : undefined), "the selection's rows");
    assert.deepStrictEqual([shown.tables[0].columns, shown.tables[0].rows], [["X", "Y", "Z"], [[1, 2, 3]]]);
    assert.match(shown.subtitle, /^1 row match reach\(X, Y\), e\(Y, Z\)/);
    // Why does this combination match?
    await api.localRunner.explain("selection", 0);
    const tree = await waitFor(() => (api.derivations.current?.fact === "selection(1, 2, 3)" ? api.derivations.current : undefined), "its derivation");
    assert.deepStrictEqual(tree.children.map((c) => c.fact), ["reach(1, 2)", "e(2, 3)"]);

    // No selection: the body item under the cursor.
    const cursor = document.positionAt(text.lastIndexOf("e(Y, Z)") + 2);
    editor.selection = new vscode.Selection(cursor, cursor);
    await vscode.commands.executeCommand("prometheux.evaluateSelection");
    const item = await waitFor(() => (api.results.current?.subtitle?.includes("match e(Y, Z)") ? api.results.current : undefined), "the item's rows");
    assert.deepStrictEqual(item.tables[0].rows, [[1, 2], [2, 3]]);
  });
}

exports.run = () => {
  const mocha = new Mocha({ ui: "tdd", timeout: 60_000, color: true });
  mocha.suite.emit("pre-require", global, "suite", mocha);
  suite("Go to Definition", definitionTests);
  suite("Local Vadalog check", localCheckTests);
  suite("Run Locally", localRunTests);
  suite("Live results", liveTests);
  suite("Quick fixes", quickFixTests);
  suite("Evaluate selection", evaluateTests);
  return new Promise((resolve, reject) => {
    mocha.run((failures) => (failures ? reject(new Error(`${failures} test(s) failed`)) : resolve()));
  });
};
