// Quick fixes (Cmd/Ctrl+.) for the local check's findings, plus "Add @output"
// on any rule whose predicate has none.
import * as vscode from "vscode";
import { annotationNames, dialectFunctionNames } from "./completion";
import { closest, codeOccurrences } from "./suggest";
import { predicateDefinitions } from "./symbols";
import type { WorkspaceIndex } from "./workspaceIndex";

const SOURCE = "vadalog-lite";

export class VadalogQuickFixes implements vscode.CodeActionProvider, vscode.Disposable {
  static readonly evaluate = vscode.CodeActionKind.Refactor.append("evaluate");
  static readonly kinds = [vscode.CodeActionKind.QuickFix, vscode.CodeActionKind.RefactorRewrite, VadalogQuickFixes.evaluate];
  private readonly registration: vscode.Disposable;

  constructor(private readonly index: WorkspaceIndex) {
    this.registration = vscode.languages.registerCodeActionsProvider("vadalog", this, { providedCodeActionKinds: VadalogQuickFixes.kinds });
  }

  async provideCodeActions(document: vscode.TextDocument, range: vscode.Range, context: vscode.CodeActionContext): Promise<vscode.CodeAction[]> {
    const actions: vscode.CodeAction[] = [];
    for (const diagnostic of context.diagnostics.filter((d) => d.source === SOURCE)) {
      actions.push(...(await this.fixesFor(document, diagnostic)));
    }
    actions.push(...this.addOutput(document, range));
    // Evaluate the selection (or the body item under the cursor) inside a rule.
    const offset = document.offsetAt(range.start);
    if (document.uri.scheme === "file" && predicateDefinitions(document.getText()).some((d) => d.kind === "rule" && d.clauseStart <= offset && offset <= d.clauseEnd)) {
      const evaluate = new vscode.CodeAction(range.isEmpty ? "Evaluate this body item" : "Evaluate selection", VadalogQuickFixes.evaluate);
      evaluate.command = { command: "prometheux.evaluateSelection", title: "Evaluate selection" };
      actions.push(evaluate);
    }
    return actions;
  }

  private async fixesFor(document: vscode.TextDocument, diagnostic: vscode.Diagnostic): Promise<vscode.CodeAction[]> {
    const message = diagnostic.message;
    const fix = (title: string, edit: vscode.WorkspaceEdit, preferred: boolean) => {
      const action = new vscode.CodeAction(title, vscode.CodeActionKind.QuickFix);
      action.edit = edit;
      action.diagnostics = [diagnostic];
      action.isPreferred = preferred;
      return action;
    };

    // "variable B appears only once in this rule; use _ if that is intended"
    const single = /^variable ([A-Z_][A-Za-z0-9_]*) appears only once/.exec(message);
    if (single && document.getText(diagnostic.range) === single[1]) {
      const edit = new vscode.WorkspaceEdit();
      edit.replace(document.uri, diagnostic.range, "_");
      return [fix(`Replace ${single[1]} with _`, edit, true)];
    }

    // "reprots_to has no facts and no rules, so it is always empty": a misspelled predicate?
    const empty = /^([a-z][A-Za-z0-9_]*) has no facts and no rules/.exec(message);
    if (empty) {
      const known = new Set(predicateDefinitions(document.getText()).map((d) => d.name));
      for (const file of await this.index.files(document.uri)) for (const d of file.definitions) known.add(d.name);
      const suggestions = closest(empty[1], known);
      return suggestions.map((name, i) => {
        const edit = new vscode.WorkspaceEdit();
        const places = codeOccurrences(document.getText(), empty[1]);
        for (const [line, col] of places) edit.replace(document.uri, new vscode.Range(line, col, line, col + empty[1].length), name);
        const where = places.length > 1 ? ` (${places.length} places)` : "";
        return fix(`Change ${empty[1]} to ${name}${where}`, edit, i === 0 && suggestions.length === 1);
      });
    }

    // "Unknown function to_uper" (the editor's wording for a function no one defines).
    const fn = /^Unknown function (\S+)/.exec(message);
    if (fn) {
      const suggestions = closest(fn[1], dialectFunctionNames());
      return suggestions.map((name, i) => {
        const edit = new vscode.WorkspaceEdit();
        edit.replace(document.uri, this.wordAt(document, diagnostic.range, fn[1]), name);
        return fix(`Change ${fn[1]} to ${name}`, edit, i === 0 && suggestions.length === 1);
      });
    }

    // "unknown or unsupported annotation @ouptut (…)"
    const annotation = /unknown or unsupported annotation @([A-Za-z_]+)/.exec(message);
    if (annotation) {
      const suggestions = closest(annotation[1], annotationNames());
      return suggestions.map((name, i) => {
        const edit = new vscode.WorkspaceEdit();
        edit.replace(document.uri, this.wordAt(document, diagnostic.range, annotation[1]), name);
        return fix(`Change @${annotation[1]} to @${name}`, edit, i === 0 && suggestions.length === 1);
      });
    }
    return [];
  }

  /** The range of `word` on the diagnostic's line, from its start (the diagnostic may cover more). */
  private wordAt(document: vscode.TextDocument, range: vscode.Range, word: string): vscode.Range {
    const text = document.lineAt(range.start.line).text;
    const at = text.indexOf(word, Math.max(0, range.start.character - 1));
    const col = at >= 0 ? at : text.indexOf(word);
    return col >= 0 ? new vscode.Range(range.start.line, col, range.start.line, col + word.length) : range;
  }

  /** "Add @output("name")" on the first line of a rule whose predicate has no @output in this file. */
  private addOutput(document: vscode.TextDocument, range: vscode.Range): vscode.CodeAction[] {
    const text = document.getText();
    const outputs = new Set([...text.matchAll(/@output\(\s*"([^"]+)"/g)].map((m) => m[1]));
    const rule = predicateDefinitions(text).find(
      (d) => d.kind === "rule" && document.positionAt(d.clauseStart).line <= range.start.line && range.start.line <= document.positionAt(d.clauseEnd).line,
    );
    if (!rule || outputs.has(rule.name)) return [];
    const action = new vscode.CodeAction(`Add @output("${rule.name}")`, vscode.CodeActionKind.RefactorRewrite);
    const end = document.positionAt(rule.clauseEnd);
    action.edit = new vscode.WorkspaceEdit();
    action.edit.insert(document.uri, new vscode.Position(end.line, document.lineAt(end.line).text.length), `\n@output("${rule.name}").`);
    return [action];
  }

  dispose(): void {
    this.registration.dispose();
  }
}
