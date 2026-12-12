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
import { type AssistantBackend, generateValidatedVadalog } from "./assistant";
import { generationText, runFailedText, runText } from "./toolText";

interface GenerateInput {
  query: string;
  context?: string;
  model?: string;
}

interface RunInput {
  program: string;
}

function textResult(text: string): vscode.LanguageModelToolResult {
  return new vscode.LanguageModelToolResult([new vscode.LanguageModelTextPart(text)]);
}

class VadalogGenerateTool implements vscode.LanguageModelTool<GenerateInput> {
  constructor(private readonly backend: AssistantBackend) {}

  async invoke(
    options: vscode.LanguageModelToolInvocationOptions<GenerateInput>,
    token: vscode.CancellationToken,
  ): Promise<vscode.LanguageModelToolResult> {
    const { query, context, model } = options.input;
    const controller = new AbortController();
    const sub = token.onCancellationRequested(() => controller.abort());
    try {
      const target = this.backend.validateTarget();
      const generation = await generateValidatedVadalog(query, {
        context,
        model,
        signal: controller.signal,
        validate: this.backend.validate,
      });
      return textResult(generationText(generation, target));
    } finally {
      sub.dispose();
    }
  }
}

class VadalogRunTool implements vscode.LanguageModelTool<RunInput> {
  constructor(private readonly backend: AssistantBackend) {}

  async invoke(
    options: vscode.LanguageModelToolInvocationOptions<RunInput>,
    _token: vscode.CancellationToken,
  ): Promise<vscode.LanguageModelToolResult> {
    const run = this.backend.run;
    if (!run) {
      return textResult("No account is connected. Add or switch to a Prometheux or Foundry account to run.");
    }
    const target = this.backend.runTarget();
    try {
      return textResult(runText(await run(options.input.program), target));
    } catch (error) {
      return textResult(runFailedText(error, target));
    }
  }
}

/** Registers the Vadalog Language Model Tools where the API exists (VS Code / Copilot). */
export function registerVadalogTool(context: vscode.ExtensionContext, backend: AssistantBackend): void {
  // `vscode.lm.registerTool` exists in VS Code 1.95+. In editors without it
  // (e.g. Cursor, whose agent uses MCP), skip quietly.
  if (!vscode.lm?.registerTool) return;
  context.subscriptions.push(
    vscode.lm.registerTool("prometheux_generateVadalog", new VadalogGenerateTool(backend)),
    vscode.lm.registerTool("prometheux_runVadalog", new VadalogRunTool(backend)),
  );
}
