// Cursor path for the Vadalog AI: Cursor's own agent does not consume VS Code
// Language Model Tools (that is Copilot's API), it consumes MCP servers. So here
// the extension runs a tiny in-process MCP server over HTTP on localhost and
// registers it with Cursor through `vscode.cursor.mcp.registerServer`. Running
// in-process (instead of spawning a node stdio server) avoids any node-on-PATH
// problem and lets the tools reach the active account's engine. The Vadalog
// reference stays on the remote service: only the request and the generated
// program cross the wire.
import * as vscode from "vscode";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { type AssistantBackend, generateValidatedVadalog } from "./assistant";
import { startMcpHttpServer } from "./mcpHttp";
import { generationText, runFailedText, runText } from "./toolText";

const SERVER_NAME = "prometheux-vadalog";
// The port this window's server last had, so a reload registers the same URL when it is free.
const PORT_KEY = "prometheux.mcp.port";

/** Cursor's own extension API (not in @types/vscode). `registerServer` returns nothing. */
interface CursorMcpApi {
  registerServer(config: { name: string; server: { url: string; headers?: Record<string, string> } }): void;
  unregisterServer?(name: string): void;
}

function cursorMcp(): CursorMcpApi | undefined {
  return (vscode as unknown as { cursor?: { mcp?: CursorMcpApi } }).cursor?.mcp;
}

function text(value: string, isError = false) {
  return { content: [{ type: "text" as const, text: value }], ...(isError ? { isError: true } : {}) };
}

function buildMcpServer(backend: AssistantBackend): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: "0.1.0" });
  const run = backend.run;
  if (run) {
    server.registerTool(
      "run_vadalog",
      {
        title: "Run Vadalog",
        description:
          "Execute a Vadalog program on the connected Prometheux/Foundry account's engine and return " +
          "its output rows — this is the agent equivalent of the extension's Run button. Use it to run " +
          "a Vadalog program; do NOT look for a local Vadalog CLI or engine. Note: execution runs on the " +
          "configured engine and may read or write the program's data sources (e.g. @bind targets). " +
          "Every result and error names the account it ran on.",
        inputSchema: {
          program: z.string().describe("The full Vadalog program to execute."),
        },
      },
      async ({ program }) => {
        const target = backend.runTarget();
        try {
          return text(runText(await run(program), target));
        } catch (error) {
          return text(runFailedText(error, target), true);
        }
      },
    );
  }
  server.registerTool(
    "generate_vadalog",
    {
      title: "Generate Vadalog",
      description:
        "Generate or fix a runnable Vadalog (Prometheux) program. ALWAYS call this tool " +
        "for ANY request that involves writing, fixing, completing, translating, or scaffolding " +
        "Vadalog — including edits to .vada or .vadalog files — instead of writing Vadalog yourself. " +
        "Hand-written Vadalog is frequently wrong on dialect details (it must use the `<-` arrow, " +
        "built-in graph functions like #TC/#CC, @bind/@qbind connectors, and monotonic aggregations); " +
        "this tool returns dialect-correct, engine-validated programs. Input: the request in natural " +
        "language, with optional existing code or schema as context.",
      inputSchema: {
        query: z.string().describe("The natural-language description of the Vadalog program to generate."),
        context: z
          .string()
          .optional()
          .describe("Optional existing Vadalog code, a schema, or input predicates to build on."),
        model: z
          .string()
          .optional()
          .describe(
            "Optional. The generation model, e.g. anthropic:claude-opus-5-5; omit to use the configured one. " +
              "Models other than the service default need a Prometheux service key.",
          ),
      },
    },
    async ({ query, context, model }) => {
      const target = backend.validateTarget();
      const generation = await generateValidatedVadalog(query, { context, model, validate: backend.validate });
      return text(generationText(generation, target));
    },
  );
  return server;
}

/**
 * Starts this window's MCP server and registers it with Cursor. No-op where Cursor's API is
 * absent (plain VS Code uses the language-model tools instead).
 */
export async function registerVadalogMcp(context: vscode.ExtensionContext, backend: AssistantBackend): Promise<void> {
  const mcp = cursorMcp();
  if (!mcp?.registerServer) return;

  const server = await startMcpHttpServer(() => buildMcpServer(backend), context.workspaceState.get<number>(PORT_KEY));
  context.subscriptions.push({ dispose: () => void server.close() });
  await context.workspaceState.update(PORT_KEY, server.port);

  try {
    mcp.registerServer({ name: SERVER_NAME, server: { url: server.url, headers: server.headers } });
    context.subscriptions.push({ dispose: () => mcp.unregisterServer?.(SERVER_NAME) });
  } catch (error) {
    // Non-fatal: if Cursor rejects programmatic registration the HTTP server is
    // simply unused; the Copilot path and the standalone MCP server stay options.
    console.warn(`Prometheux: Cursor MCP registration failed: ${String(error)}`);
  }
}
