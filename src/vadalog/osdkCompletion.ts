// Completes the target of an osdk bind with the object types and actions of the Foundry
// ontology in the workspace, and writes the @schema (and an action's @output) that goes with it.
// The ontology is the `ontology-metadata.json` that `foundry generate-osdk` writes; the one
// nearest the program wins when a workspace has several.
import * as vscode from "vscode";
import { type OsdkTarget, osdkBindCompletion, osdkBindSlot, osdkTargets, readOsdkMetadata } from "./osdkBinds";

const METADATA_GLOB = "**/osdk-output/**/ontology-metadata.json";

/** The metadata files of the workspace and their targets, reread when a file changes. */
class OsdkMetadata implements vscode.Disposable {
  private files: Promise<vscode.Uri[]> | undefined;
  private readonly targets = new Map<string, Promise<OsdkTarget[]>>();
  private readonly watcher = vscode.workspace.createFileSystemWatcher(METADATA_GLOB);

  constructor() {
    this.watcher.onDidCreate(() => this.forget());
    this.watcher.onDidDelete(() => this.forget());
    this.watcher.onDidChange((uri) => this.targets.delete(uri.toString()));
  }

  /** The targets of the metadata nearest the document; none when the workspace has no metadata. */
  async targetsFor(document: vscode.TextDocument): Promise<OsdkTarget[]> {
    this.files ??= Promise.resolve(vscode.workspace.findFiles(METADATA_GLOB, "**/node_modules/**"));
    const file = nearest(await this.files, document.uri);
    if (!file) return [];
    const key = file.toString();
    if (!this.targets.has(key)) this.targets.set(key, readTargets(file));
    return (await this.targets.get(key)) ?? [];
  }

  dispose(): void {
    this.watcher.dispose();
  }

  private forget(): void {
    this.files = undefined;
    this.targets.clear();
  }
}

async function readTargets(file: vscode.Uri): Promise<OsdkTarget[]> {
  try {
    const json: unknown = JSON.parse(new TextDecoder().decode(await vscode.workspace.fs.readFile(file)));
    return osdkTargets(readOsdkMetadata(json));
  } catch {
    return [];
  }
}

/** The metadata file whose project directory holds the document most closely, else the first. */
function nearest(files: vscode.Uri[], document: vscode.Uri): vscode.Uri | undefined {
  const project = (file: vscode.Uri) => file.path.slice(0, file.path.indexOf("/osdk-output/") + 1);
  const holding = files
    .filter((file) => document.path.startsWith(project(file)))
    .sort((a, b) => project(b).length - project(a).length);
  return holding[0] ?? files[0];
}

function completionItem(
  document: vscode.TextDocument,
  position: vscode.Position,
  target: OsdkTarget,
): vscode.CompletionItem | undefined {
  const line = document.lineAt(position.line);
  const slot = osdkBindSlot(line.text.slice(0, position.character));
  if (!slot) return undefined;
  const edit = osdkBindCompletion(line.text, position.character, slot, target, document.getText());
  const at = (offset: number) => new vscode.Position(position.line, offset);
  const objectType = target.kind === "objectType";
  const item = new vscode.CompletionItem(
    { label: target.name, description: target.apiName },
    objectType ? vscode.CompletionItemKind.Class : vscode.CompletionItemKind.Event,
  );
  item.detail = objectType ? "object type: read every property" : "action: each derived fact calls it";
  item.documentation = new vscode.MarkdownString(
    `Columns: ${target.columns.map((column) => `\`${column}\``).join(", ")}.\n\nKeep only the ones the rules use${objectType ? "" : " (and every required parameter)"}.`,
  );
  item.filterText = target.apiName;
  item.insertText = edit.insertText;
  item.range = new vscode.Range(at(slot.targetOffset), at(edit.replaceEnd));
  item.additionalTextEdits = [
    ...(edit.outputBefore ? [vscode.TextEdit.insert(at(0), `${edit.outputBefore}\n`)] : []),
    ...(edit.predicate ? [vscode.TextEdit.insert(at(slot.predicateOffset), edit.predicate)] : []),
    ...(edit.schemaAfter ? [vscode.TextEdit.insert(line.range.end, `\n${edit.schemaAfter}`)] : []),
  ];
  return item;
}

/** Register the osdk bind completion for Vadalog documents. */
export function registerOsdkBindCompletion(context: vscode.ExtensionContext): void {
  const metadata = new OsdkMetadata();
  const provider: vscode.CompletionItemProvider = {
    async provideCompletionItems(document, position) {
      if (!osdkBindSlot(document.lineAt(position.line).text.slice(0, position.character))) return undefined;
      const targets = await metadata.targetsFor(document);
      const items = targets.flatMap((target) => completionItem(document, position, target) ?? []);
      return new vscode.CompletionList(items, false);
    },
  };
  context.subscriptions.push(metadata, vscode.languages.registerCompletionItemProvider("vadalog", provider, '"'));
}
