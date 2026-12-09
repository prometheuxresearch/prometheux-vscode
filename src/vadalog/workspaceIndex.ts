// What the workspace's Vadalog files define, shared by Go to Definition and
// the local check (a predicate defined in another file is not "always empty").
// Open documents are read live; other files are read once and cached until a
// file watcher sees them change.
import * as vscode from "vscode";
import { type Definition, predicateDefinitions } from "./symbols";

const FILES = "**/*.{vada,vadalog}";
const EXCLUDE = "**/{node_modules,.git,.vscode-test}/**";
const MAX_FILES = 2_000;

export interface Lines {
  positionAt(offset: number): vscode.Position;
}

export interface IndexedFile {
  uri: vscode.Uri;
  text: string;
  lines: Lines;
  definitions: Definition[];
}

/** Line/column lookup for a file that is not open. */
function lineIndex(text: string): Lines {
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

export class WorkspaceIndex implements vscode.Disposable {
  private readonly closed = new Map<string, IndexedFile>();
  private uris: Promise<vscode.Uri[]> | undefined;
  private readonly watcher = vscode.workspace.createFileSystemWatcher(FILES);
  private readonly changed = new vscode.EventEmitter<void>();
  /** A Vadalog file was saved, created, changed on disk or deleted. */
  readonly onDidChange = this.changed.event;
  private readonly subscriptions: vscode.Disposable[];

  constructor() {
    const forget = (uri: vscode.Uri, listChanged: boolean) => {
      this.closed.delete(uri.toString());
      if (listChanged) this.uris = undefined;
      this.changed.fire();
    };
    this.subscriptions = [
      this.watcher,
      this.changed,
      this.watcher.onDidChange((uri) => forget(uri, false)),
      this.watcher.onDidCreate((uri) => forget(uri, true)),
      this.watcher.onDidDelete((uri) => forget(uri, true)),
      vscode.workspace.onDidSaveTextDocument((document) => {
        if (document.languageId === "vadalog") this.changed.fire();
      }),
    ];
  }

  /** Every indexed Vadalog file but `except`, open documents as currently edited. */
  async files(except?: vscode.Uri, token?: vscode.CancellationToken): Promise<IndexedFile[]> {
    this.uris ??= Promise.resolve(vscode.workspace.findFiles(FILES, EXCLUDE, MAX_FILES));
    const out: IndexedFile[] = [];
    for (const uri of await this.uris) {
      if (token?.isCancellationRequested) break;
      if (except && uri.toString() === except.toString()) continue;
      const open = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString());
      if (open) {
        const text = open.getText();
        out.push({ uri, text, lines: open, definitions: predicateDefinitions(text) });
        continue;
      }
      const file = await this.read(uri);
      if (file) out.push(file);
    }
    return out;
  }

  /** The names among `names` that another workspace file defines. */
  async definedElsewhere(names: string[], except: vscode.Uri): Promise<Set<string>> {
    if (!names.length) return new Set();
    const wanted = new Set(names);
    const found = new Set<string>();
    for (const file of await this.files(except)) {
      for (const d of file.definitions) if (wanted.has(d.name)) found.add(d.name);
    }
    return found;
  }

  private async read(uri: vscode.Uri): Promise<IndexedFile | undefined> {
    const key = uri.toString();
    const cached = this.closed.get(key);
    if (cached) return cached;
    try {
      const text = new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
      const file = { uri, text, lines: lineIndex(text), definitions: predicateDefinitions(text) };
      this.closed.set(key, file);
      return file;
    } catch {
      return undefined;
    }
  }

  dispose(): void {
    for (const subscription of this.subscriptions) subscription.dispose();
  }
}
