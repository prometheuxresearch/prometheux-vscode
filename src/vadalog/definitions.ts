// Go to Definition (F12, Cmd/Ctrl+click) for Vadalog predicates: the rule
// heads, facts and @bind sources that define the predicate under the cursor.
// The open file first; when it doesn't define the predicate, the workspace's
// other Vadalog files (e.g. the concepts of a downloaded ontology).
import * as vscode from "vscode";
import { type Definition, definitionsOf } from "./symbols";
import type { Lines, WorkspaceIndex } from "./workspaceIndex";

const LANGUAGE_ID = "vadalog";
/** A predicate name; variables start upper case and are not predicates. */
const WORD = /[a-z][A-Za-z0-9_]*/;
const ORDER: Record<Definition["kind"], number> = { rule: 0, fact: 1, bind: 2 };

function locationLink(uri: vscode.Uri, lines: Lines, d: Definition, origin: vscode.Range): vscode.LocationLink {
  const start = lines.positionAt(d.start);
  return {
    originSelectionRange: origin,
    targetUri: uri,
    targetRange: new vscode.Range(lines.positionAt(d.clauseStart), lines.positionAt(d.clauseEnd)),
    targetSelectionRange: new vscode.Range(start, start.translate(0, d.name.length)),
  };
}

export class VadalogDefinitionProvider implements vscode.DefinitionProvider, vscode.Disposable {
  private readonly registration: vscode.Disposable;

  constructor(private readonly index: WorkspaceIndex) {
    this.registration = vscode.languages.registerDefinitionProvider(LANGUAGE_ID, this);
  }

  async provideDefinition(
    document: vscode.TextDocument,
    position: vscode.Position,
    token: vscode.CancellationToken,
  ): Promise<vscode.LocationLink[] | undefined> {
    const range = document.getWordRangeAtPosition(position, WORD);
    if (!range) return undefined;
    // `math:abs(...)`: a namespace, not a predicate.
    if (document.getText(new vscode.Range(range.end, range.end.translate(0, 1))) === ":") return undefined;
    const name = document.getText(range);

    const local = definitionsOf(document.getText(), name);
    if (local.length) return local.map((d) => locationLink(document.uri, document, d, range));

    const links: vscode.LocationLink[] = [];
    for (const file of await this.index.files(document.uri, token)) {
      const defs = file.definitions.filter((d) => d.name === name).sort((a, b) => ORDER[a.kind] - ORDER[b.kind]);
      for (const d of defs) links.push(locationLink(file.uri, file.lines, d, range));
    }
    return token.isCancellationRequested || !links.length ? undefined : links;
  }

  dispose(): void {
    this.registration.dispose();
  }
}
