// Ships a Cursor rule, bundled inside the extension, that tells Cursor's agent to
// reach for the generate_vadalog MCP tool when writing Vadalog (so it does so
// without the user having to ask). The rule lives in the extension's
// `cursor-plugins/` directory and is registered through Cursor's own plugin API —
// nothing is written to the user's workspace and the Vadalog reference is never
// exposed (the rule only says "use the tool"). No-op outside Cursor.
import * as path from "node:path";
import * as vscode from "vscode";

/** Minimal shape of Cursor's plugin API (not in @types/vscode). */
interface CursorPluginsApi {
  registerPath(pluginsDir: string): void;
  unregisterPath(pluginsDir: string): void;
}
function cursorPlugins(): CursorPluginsApi | undefined {
  return (vscode as unknown as { cursor?: { plugins?: CursorPluginsApi } }).cursor?.plugins;
}

export function registerCursorRules(context: vscode.ExtensionContext): void {
  const plugins = cursorPlugins();
  if (!plugins?.registerPath) return;
  // Register the parent directory that contains the `prometheux-vadalog/` plugin.
  const dir = path.join(context.extensionUri.fsPath, "cursor-plugins");
  try {
    plugins.registerPath(dir);
    // registerPath is not a Disposable: clean up explicitly.
    context.subscriptions.push({ dispose: () => plugins.unregisterPath?.(dir) });
  } catch (error) {
    console.warn(`Prometheux: Cursor rule registration failed: ${String(error)}`);
  }
}
