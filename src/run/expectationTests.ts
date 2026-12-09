// Pinned results in VS Code's Test panel: one test per pinned predicate,
// grouped by Vadalog file. Running a test runs the file on vadalog-lite and
// compares the predicate's rows with `<name>.expected.json`; a failure opens
// as an expected-vs-actual diff of the rows.
import * as vscode from "vscode";
import { vliteBinary } from "../vadalog/localDiagnostics";
import { definitionsOf } from "../vadalog/symbols";
import type { WorkspaceIndex } from "../vadalog/workspaceIndex";
import { readExpectations, rowsText, vadaPathOf, verdict } from "./expectations";
import { assemble, missingParams, runLocal, type SourceFile } from "./localRun";
import type { LocalRunner } from "./localRunner";

export type Outcome = "passed" | "failed" | "errored";

export class ExpectationTests implements vscode.Disposable {
  private readonly controller = vscode.tests.createTestController("prometheux.expectations", "Vadalog expected rows");
  private readonly watcher = vscode.workspace.createFileSystemWatcher("**/*.expected.json");
  private readonly subscriptions: vscode.Disposable[];

  constructor(
    private readonly extensionPath: string,
    private readonly index: WorkspaceIndex,
    private readonly runner: LocalRunner,
    onDidPin: vscode.Event<vscode.Uri>,
  ) {
    this.controller.createRunProfile("Run", vscode.TestRunProfileKind.Run, (request, token) => this.runRequest(request, token), true);
    this.controller.refreshHandler = () => this.discover();
    const refresh = () => void this.discover();
    this.subscriptions = [
      this.controller,
      this.watcher,
      this.watcher.onDidCreate(refresh),
      this.watcher.onDidChange(refresh),
      this.watcher.onDidDelete(refresh),
      onDidPin(refresh),
    ];
    void this.discover();
  }

  /** One item per Vadalog file with pinned rows, one child per pinned predicate. */
  async discover(): Promise<void> {
    const files = await vscode.workspace.findFiles("**/*.expected.json", "**/{node_modules,.git}/**");
    const items: vscode.TestItem[] = [];
    for (const file of files) {
      const vada = vadaPathOf(file.fsPath);
      const expectations = vada && readExpectations(vada);
      if (!vada || !expectations) continue;
      const uri = vscode.Uri.file(vada);
      const item = this.controller.createTestItem(uri.toString(), vscode.workspace.asRelativePath(uri), uri);
      let text = "";
      try {
        text = new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
      } catch {
        // the file went away; its tests still show
      }
      for (const [name, expected] of Object.entries(expectations.predicates)) {
        const child = this.controller.createTestItem(`${uri.toString()}#${name}`, name, uri);
        const def = definitionsOf(text, name)[0];
        if (def) {
          const line = text.slice(0, def.start).split("\n").length - 1;
          child.range = new vscode.Range(line, 0, line, 0);
        }
        child.description = `${expected.rows.length.toLocaleString()} rows`;
        item.children.add(child);
      }
      items.push(item);
    }
    this.controller.items.replace(items);
  }

  /** Run the expectations of one file (or every file); outcome per predicate. Used by tests too. */
  async check(only?: vscode.Uri): Promise<Record<string, { outcome: Outcome; message?: string }>> {
    await this.discover();
    const out: Record<string, { outcome: Outcome; message?: string }> = {};
    const run = this.controller.createTestRun(new vscode.TestRunRequest(), "expected rows", false);
    try {
      for (const [, item] of this.controller.items) {
        if (only && item.uri?.toString() !== only.toString()) continue;
        Object.assign(out, await this.runFile(item, [...collect(item)], run));
      }
    } finally {
      run.end();
    }
    return out;
  }

  private async runRequest(request: vscode.TestRunRequest, token: vscode.CancellationToken): Promise<void> {
    const run = this.controller.createTestRun(request);
    try {
      const byFile = new Map<vscode.TestItem, vscode.TestItem[]>();
      const requested = request.include ?? [...this.controller.items].map(([, item]) => item);
      for (const item of requested) {
        const fileItem = item.parent ?? item;
        const children = item.parent ? [item] : [...collect(item)];
        byFile.set(fileItem, [...(byFile.get(fileItem) ?? []), ...children]);
      }
      for (const [fileItem, children] of byFile) {
        if (token.isCancellationRequested) break;
        await this.runFile(fileItem, children, run);
      }
    } finally {
      run.end();
    }
  }

  private async runFile(fileItem: vscode.TestItem, children: vscode.TestItem[], run: vscode.TestRun) {
    const out: Record<string, { outcome: Outcome; message?: string }> = {};
    const uri = fileItem.uri as vscode.Uri;
    for (const child of children) run.started(child);
    const fail = (child: vscode.TestItem, message: string) => {
      run.errored(child, new vscode.TestMessage(message));
      out[child.label] = { outcome: "errored", message };
    };
    try {
      const bin = vliteBinary(this.extensionPath);
      const open = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString());
      const text = open?.getText() ?? new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
      const entry: SourceFile = { label: vscode.workspace.asRelativePath(uri), path: uri.fsPath, text };
      const definers = async (name: string): Promise<SourceFile[]> =>
        (await this.index.files(uri))
          .filter((f) => f.uri.scheme === "file" && f.definitions.some((d) => d.name === name))
          .map((f) => ({ label: vscode.workspace.asRelativePath(f.uri), path: f.uri.fsPath, text: f.text }));
      const assembly = await assemble(bin, entry, definers);
      const saved = this.runner.savedParams();
      const missing = missingParams(assembly.program).filter((p) => !(p in saved));
      if (missing.length) {
        for (const child of children) fail(child, `Needs a value for ${missing.map((m) => `\${${m}}`).join(", ")}: run the file once with ⚡.`);
        return out;
      }
      const params = Object.fromEntries(missingParams(assembly.program).map((p) => [p, saved[p]]));
      const started = Date.now();
      const result = await runLocal(bin, assembly.program, 0, undefined, params, true);
      const rows = result.evaluation.resultSet as Record<string, unknown[][]>;
      const expectations = readExpectations(uri.fsPath);
      for (const child of children) {
        const expected = expectations?.predicates[child.label];
        if (!expected) {
          fail(child, "No expected rows any more.");
          continue;
        }
        const actual = rows[child.label] ?? [];
        const v = verdict(expected, actual);
        if (v.ok) {
          run.passed(child, Date.now() - started);
          out[child.label] = { outcome: "passed" };
        } else {
          const message = vscode.TestMessage.diff(
            `${child.label}: ${v.label}`,
            rowsText(expected.columns, expected.rows),
            rowsText(expected.columns, actual),
          );
          if (child.range) message.location = new vscode.Location(uri, child.range);
          run.failed(child, message, Date.now() - started);
          out[child.label] = { outcome: "failed", message: v.label };
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      for (const child of children) fail(child, message);
    }
    return out;
  }

  dispose(): void {
    for (const subscription of this.subscriptions) subscription.dispose();
  }
}

function* collect(item: vscode.TestItem): Generator<vscode.TestItem> {
  for (const [, child] of item.children) yield child;
}
