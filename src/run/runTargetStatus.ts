// Where ▶ Run sends the open Vadalog file, shown in the status bar and chosen
// from there: this file or its folder, always local or always on the platform.
// The choices are rules in the workspace settings (`prometheux.run.targets`),
// so they last and can be shared. Platform concepts always run on the platform.
import * as vscode from "vscode";
import { folderRule, type RunTarget, type TargetDecision, targetFor } from "./runTarget";

const SECTION = "prometheux";

function isLocalVadalog(document: vscode.TextDocument | undefined): document is vscode.TextDocument {
  return !!document && document.languageId === "vadalog" && document.uri.scheme === "file";
}

/** The run target of a workspace file; platform for anything else (concepts, untitled files). */
export function runTargetOf(uri: vscode.Uri): TargetDecision {
  if (uri.scheme !== "file") return { target: "platform" };
  const config = vscode.workspace.getConfiguration(SECTION, uri);
  const rules = config.get<Record<string, unknown>>("run.targets", {});
  const fallback = config.get<RunTarget>("run.defaultTarget", "platform") === "local" ? "local" : "platform";
  return targetFor(vscode.workspace.asRelativePath(uri, false), rules, fallback);
}

const describe = (target: RunTarget) => (target === "local" ? "locally on vadalog-lite" : "on the platform");

export class RunTargetStatus implements vscode.Disposable {
  private readonly item = vscode.window.createStatusBarItem("prometheux.runTarget", vscode.StatusBarAlignment.Left, 48);
  private readonly subscriptions: vscode.Disposable[];

  constructor() {
    this.item.name = "Prometheux run target";
    this.item.command = "prometheux.chooseRunTarget";
    this.subscriptions = [
      this.item,
      vscode.window.onDidChangeActiveTextEditor(() => this.refresh()),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration(`${SECTION}.run`)) this.refresh();
      }),
    ];
    this.refresh();
  }

  refresh(): void {
    const document = vscode.window.activeTextEditor?.document;
    if (!isLocalVadalog(document)) {
      this.item.hide();
      return;
    }
    const { target, rule } = runTargetOf(document.uri);
    this.item.text = target === "local" ? "$(zap) Local" : "$(cloud) Platform";
    this.item.tooltip = `▶ runs this file ${describe(target)}${rule ? ` (rule "${rule}")` : " (the default)"}.\nClick to change.`;
    this.item.show();
  }

  /** The quick pick behind the status bar item. */
  async choose(uri?: vscode.Uri): Promise<void> {
    const target = uri ?? vscode.window.activeTextEditor?.document.uri;
    if (!target || target.scheme !== "file") {
      vscode.window.showInformationMessage("Open a Vadalog file of the workspace to choose where it runs.");
      return;
    }
    const config = vscode.workspace.getConfiguration(SECTION, target);
    const rules = { ...config.get<Record<string, RunTarget>>("run.targets", {}) };
    const file = vscode.workspace.asRelativePath(target, false);
    const folder = folderRule(file);
    const current = runTargetOf(target);
    const fallback = config.get<RunTarget>("run.defaultTarget", "platform");

    type Pick = vscode.QuickPickItem & { apply: () => Promise<void> };
    const where = vscode.workspace.workspaceFolders ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
    const setRule = (key: string, value: RunTarget | undefined) => async () => {
      if (value) rules[key] = value;
      else delete rules[key];
      await config.update("run.targets", Object.keys(rules).length ? rules : undefined, where);
    };
    const folderName = folder === "**" ? "the workspace" : `${folder.slice(0, -3)}/`;
    const items: Pick[] = [
      { label: "$(zap) Always run this file locally", description: file, apply: setRule(file, "local") },
      { label: "$(cloud) Always run this file on the platform", description: file, apply: setRule(file, "platform") },
      { label: `$(zap) Always run files in ${folderName} locally`, description: folder, apply: setRule(folder, "local") },
      { label: `$(cloud) Always run files in ${folderName} on the platform`, description: folder, apply: setRule(folder, "platform") },
    ];
    if (current.rule) {
      items.push({ label: "$(discard) Remove the rule that applies", description: current.rule, apply: setRule(current.rule, undefined) });
    }
    const other: RunTarget = fallback === "local" ? "platform" : "local";
    items.push({
      label: `$(settings-gear) Default for files without a rule: ${describe(other)}`,
      description: `now ${describe(fallback)}`,
      apply: async () => config.update("run.defaultTarget", other, where),
    });
    const picked = await vscode.window.showQuickPick(items, {
      title: `▶ runs ${file} ${describe(current.target)}${current.rule ? ` (rule "${current.rule}")` : ""}`,
      placeHolder: "Where should ▶ run it?",
    });
    if (!picked) return;
    await picked.apply();
    this.refresh();
  }

  dispose(): void {
    for (const subscription of this.subscriptions) subscription.dispose();
  }
}
