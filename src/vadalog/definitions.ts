// Go to Definition (F12, Cmd/Ctrl+click) for Vadalog predicates: the rule
// heads, facts and @bind sources that define the predicate under the cursor.
// The open file first; when it doesn't define the predicate, the workspace's
// other Vadalog files (e.g. the concepts of a downloaded ontology).
import * as vscode from "vscode";
import { type Definition, definitionsOf } from "./symbols";

const LANGUAGE_ID = "vadalog";
const FILES = "**/*.{vada,vadalog}";
const EXCLUDE = "**/{node_modules,.git,.vscode-test}/**";
const MAX_FILES = 2_000;
/** A predicate name; variables start upper case and are not predicates. */
const WORD = /[a-z][A-Za-z0-9_]*/;

function locationLink(uri: vscode.Uri, document: { positionAt(offset: number): vscode.Position }, d: Definition, origin: vscode.Range): vscode.LocationLink {
  const start = document.positionAt(d.start);
  return {
    originSelectionRange: origin,
    targetUri: uri,
    targetRange: new vscode.Range(document.positionAt(d.clauseStart), document.positionAt(d.clauseEnd)),
    targetSelectionRange: new vscode.Range(start, start.translate(0, d.name.length)),
  };
}

/** Line/column lookup for a file that is not open. */
function positions(text: string): { positionAt(offset: number): vscode.Position } {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === "\n") starts.push(i + 1);
  return {
    positionAt(offset: number) {
      let lo = 0;
      let hi = starts.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (starts[mid] <= offset) lo = mid;
        else hi = mid - 1;
      }
      return new vscode.Position(lo, offset - starts[lo]);
    },
  };
}

export class VadalogDefinitionProvider implements vscode.DefinitionProvider, vscode.Disposable {
  /** Text of workspace files that are not open, read once and dropped when they change. */
  private readonly cache = new Map<string, string>();
  private readonly watcher = vscode.workspace.createFileSystemWatcher(FILES);
  private readonly subscriptions: vscode.Disposable[];

  constructor() {
    const forget = (uri: vscode.Uri) => this.cache.delete(uri.toString());
    this.subscriptions = [
      this.watcher,
      this.watcher.onDidChange(forget),
      this.watcher.onDidCreate(forget),
      this.watcher.onDidDelete(forget),
      vscode.languages.registerDefinitionProvider(LANGUAGE_ID, this),
    ];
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
    const files = await vscode.workspace.findFiles(FILES, EXCLUDE, MAX_FILES, token);
    for (const uri of files) {
      if (token.isCancellationRequested) return undefined;
      if (uri.toString() === document.uri.toString()) continue;
      const open = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString());
      const text = open?.getText() ?? (await this.read(uri));
      if (text === undefined || !text.includes(name)) continue;
      const lines = open ?? positions(text);
      for (const d of definitionsOf(text, name)) links.push(locationLink(uri, lines, d, range));
    }
    return links.length ? links : undefined;
  }

  private async read(uri: vscode.Uri): Promise<string | undefined> {
    const key = uri.toString();
    const cached = this.cache.get(key);
    if (cached !== undefined) return cached;
    try {
      const text = new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
      this.cache.set(key, text);
      return text;
    } catch {
      return undefined;
    }
  }

  dispose(): void {
    for (const subscription of this.subscriptions) subscription.dispose();
  }
}
