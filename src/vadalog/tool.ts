// A VS Code Language Model Tool that Copilot's agent mode can invoke to get a
// runnable Vadalog program from a natural-language request. The Vadalog knowledge
// lives in the remote service's system prompt, so only the request and the
// generated program cross the wire — the reference never ships to the client.
//
// When a validator is provided, the tool also validates the program on the active
// account's engine and self-corrects validation errors (no execution, no writes;
// running a program stays an explicit, user-confirmed action).
//
// Cursor's own agent does not consume `vscode.lm` tools (it uses MCP instead);
// this file is the VS Code / Copilot path.
import * as vscode from "vscode";
import { formatRunResult, generateValidatedVadalog, type ProgramRunner, type ProgramValidator } from "./assistant";

interface GenerateInput {
  query: string;
  context?: string;
}

interface RunInput {
  program: string;
}

class VadalogGenerateTool implements vscode.LanguageModelTool<GenerateInput> {
  constructor(private readonly validate?: ProgramValidator) {}

  async invoke(
    options: vscode.LanguageModelToolInvocationOptions<GenerateInput>,
    token: vscode.CancellationToken,
  ): Promise<vscode.LanguageModelToolResult> {
    const { query, context } = options.input;
    const controller = new AbortController();
    const sub = token.onCancellationRequested(() => controller.abort());
    try {
      const { code, response, model, valid, validationError } = await generateValidatedVadalog(query, {
        context,
        signal: controller.signal,
        validate: this.validate,
      });
      if (!code) {
        return new vscode.LanguageModelToolResult([
          new vscode.LanguageModelTextPart(response || "No Vadalog program was generated."),
        ]);
      }
      const status =
        valid === true
          ? " — validated on your engine"
          : valid === false
            ? ` — did not pass validation: ${validationError ?? "unknown error"}`
            : "";
      const body = `Generated Vadalog${model ? ` (via ${model})` : ""}${status}:\n\n\`\`\`vadalog\n${code}\n\`\`\``;
      return new vscode.LanguageModelToolResult([new vscode.LanguageModelTextPart(body)]);
    } finally {
      sub.dispose();
    }
  }
}

class VadalogRunTool implements vscode.LanguageModelTool<RunInput> {
  constructor(private readonly run?: ProgramRunner) {}

  async invoke(
    options: vscode.LanguageModelToolInvocationOptions<RunInput>,
    _token: vscode.CancellationToken,
  ): Promise<vscode.LanguageModelToolResult> {
    if (!this.run) {
      return new vscode.LanguageModelToolResult([
        new vscode.LanguageModelTextPart("No account is connected. Add or switch to a Prometheux or Foundry account to run."),
      ]);
    }
    try {
      const result = await this.run(options.input.program);
      return new vscode.LanguageModelToolResult([new vscode.LanguageModelTextPart(formatRunResult(result))]);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return new vscode.LanguageModelToolResult([new vscode.LanguageModelTextPart(`Run failed: ${message}`)]);
    }
  }
}

/** Registers the Vadalog Language Model Tools where the API exists (VS Code / Copilot). */
export function registerVadalogTool(
  context: vscode.ExtensionContext,
  validate?: ProgramValidator,
  run?: ProgramRunner,
): void {
  // `vscode.lm.registerTool` exists in VS Code 1.95+. In editors without it
  // (e.g. Cursor, whose agent uses MCP), skip quietly.
  if (!vscode.lm?.registerTool) return;
  context.subscriptions.push(
    vscode.lm.registerTool("prometheux_generateVadalog", new VadalogGenerateTool(validate)),
    vscode.lm.registerTool("prometheux_runVadalog", new VadalogRunTool(run)),
  );
}
