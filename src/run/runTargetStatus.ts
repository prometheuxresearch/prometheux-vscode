// Where ▶ Run sends the open Vadalog file, shown in the status bar and chosen
// from there: this file or its folder, always local or always on the platform.
// The choices are rules in the workspace settings (`prometheux.run.targets`),
// so they last and can be shared. Platform concepts always run on the platform.
import * as vscode from "vscode";
import { folderRules, type RunTarget, type TargetDecision, targetFor, WORKSPACE_RULE } from "./runTarget";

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
    const current = runTargetOf(target);

    type Pick = vscode.QuickPickItem & { apply?: () => Promise<void> };
    const where = vscode.workspace.workspaceFolders ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
    const setRule = (key: string, value: RunTarget | undefined) => async () => {
      if (value) rules[key] = value;
      else delete rules[key];
      await config.update("run.targets", Object.keys(rules).length ? rules : undefined, where);
    };
    const pair = (scope: string, key: string): Pick[] => [
      { label: `$(zap) Always run ${scope} locally`, description: key, apply: setRule(key, "local") },
      { label: `$(cloud) Always run ${scope} on the platform`, description: key, apply: setRule(key, "platform") },
    ];
    const separator = (label: string): Pick => ({ label, kind: vscode.QuickPickItemKind.Separator });
    const items: Pick[] = [separator("This file"), ...pair("this file", file)];
    for (const folder of folderRules(file)) {
      items.push(separator(`Folder ${folder.slice(0, -2)}`), ...pair(`every file in ${folder.slice(0, -2)}`, folder));
    }
    items.push(separator("Workspace"), ...pair("every file in the workspace", WORKSPACE_RULE));
    if (current.rule) {
      items.push(separator(""), { label: "$(discard) Remove the rule that applies", description: current.rule, apply: setRule(current.rule, undefined) });
    }
    const picked = await vscode.window.showQuickPick(items, {
      title: `▶ runs ${file} ${describe(current.target)}${current.rule ? ` (rule "${current.rule}")` : ""}`,
      placeHolder: "Where should ▶ run it?",
    });
    if (!picked?.apply) return;
    await picked.apply();
    this.refresh();
  }

  dispose(): void {
    for (const subscription of this.subscriptions) subscription.dispose();
  }
}
