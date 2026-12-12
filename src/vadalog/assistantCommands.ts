// Commands for the Vadalog AI service: store a Prometheux service key, and pick the generation
// model among the ones the service offers.
import * as vscode from "vscode";
import { assistantKey, assistantModel, assistantModels, assistantUrl, setAssistantKey } from "./assistant";

const KEY_PATTERN = /^pxv_[0-9a-f]{8}_[A-Za-z0-9_-]{43}$/;
const SET_KEY = "Set Key";

/** Ask for the service key of the current service URL; an empty answer removes it. */
export async function promptAssistantKey(): Promise<void> {
  const url = assistantUrl();
  const hadKey = Boolean(await assistantKey());
  const key = await vscode.window.showInputBox({
    title: "Vadalog Assistant Key",
    prompt: `Prometheux service key for ${url}${hadKey ? " (leave empty to remove the current one)" : ""}`,
    placeHolder: "pxv_…",
    password: true,
    ignoreFocusOut: true,
    validateInput: (value) =>
      !value.trim() || KEY_PATTERN.test(value.trim()) ? undefined : "A service key looks like pxv_<8 hex>_<43 characters>.",
  });
  if (key === undefined) return;
  await setAssistantKey(key);
  const message = key.trim() ? `Vadalog Assistant key saved for ${url}.` : `Vadalog Assistant key removed for ${url}.`;
  void vscode.window.showInformationMessage(message);
}

interface ModelItem extends vscode.QuickPickItem {
  model: string;
  requiresKey: boolean;
}

/** Pick the generation model from the service's list and save it to `prometheux.assistant.model`. */
export async function chooseAssistantModel(): Promise<void> {
  const catalogue = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: "Loading Vadalog Assistant models…" },
    () => assistantModels(),
  );
  const current = assistantModel();
  const items: ModelItem[] = catalogue.models.map((m) => ({
    label: m.id,
    description: [
      m.id === catalogue.default ? "service default" : undefined,
      m.requires_key ? "needs a service key" : undefined,
      m.id === current || m.name === current ? "current" : undefined,
    ]
      .filter(Boolean)
      .join(" · "),
    model: m.id === catalogue.default ? "" : m.id,
    requiresKey: m.requires_key,
  }));
  const picked = await vscode.window.showQuickPick(items, {
    title: "Vadalog Assistant Model",
    placeHolder: "Models marked “needs a service key” need a Prometheux key that allows them",
  });
  if (!picked) return;
  await vscode.workspace
    .getConfiguration("prometheux")
    .update("assistant.model", picked.model, vscode.ConfigurationTarget.Global);
  if (!picked.requiresKey) {
    void vscode.window.showInformationMessage(`Vadalog Assistant now uses ${picked.label}.`);
    return;
  }
  const action = await vscode.window.showWarningMessage(
    `Vadalog Assistant now uses ${picked.label}, which needs a Prometheux service key that allows it.`,
    SET_KEY,
  );
  if (action === SET_KEY) await promptAssistantKey();
}
