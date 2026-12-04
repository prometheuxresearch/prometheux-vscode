// Cursor path for the Vadalog AI: Cursor's own agent does not consume VS Code
// Language Model Tools (that is Copilot's API), it consumes MCP servers. So here
// the extension runs a tiny in-process MCP server over HTTP on localhost and
// registers it with Cursor through `vscode.cursor.mcp.registerServer`. Running
// in-process (instead of spawning a node stdio server) avoids any node-on-PATH
// problem and lets a later version reach the active account's engine for
// generate-and-validate. The Vadalog reference stays on the remote service:
// only the request and the generated program cross the wire.
import * as http from "node:http";
import { randomUUID } from "node:crypto";
import * as vscode from "vscode";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import { formatRunResult, generateValidatedVadalog, type ProgramRunner, type ProgramValidator } from "./assistant";

const SERVER_NAME = "prometheux-vadalog";
// A FIXED loopback port keeps the MCP URL stable across re-activations and windows. With a random
// port (listen(0)), every re-activation registers a different URL under the same server name, which
// Cursor sees as a flapping server (connected → error → red). A stable URL avoids that. If the port
// is already taken, another window/activation already serves this MCP here, so we reuse its URL.
const MCP_PORT = 51734;

/** Minimal shape of Cursor's own extension API (not in @types/vscode). */
interface CursorMcpApi {
  registerServer(config: {
    name: string;
    server: { url: string; headers?: Record<string, string> };
  }): vscode.Disposable | Promise<vscode.Disposable> | void;
}

/** True only for a real VS Code Disposable (an object with a `dispose` method). */
function isDisposable(value: unknown): value is vscode.Disposable {
  return typeof (value as vscode.Disposable | undefined)?.dispose === "function";
}
function cursorMcp(): CursorMcpApi | undefined {
  return (vscode as unknown as { cursor?: { mcp?: CursorMcpApi } }).cursor?.mcp;
}

function buildMcpServer(validate?: ProgramValidator, run?: ProgramRunner): McpServer {
  const server = new McpServer({ name: SERVER_NAME, version: "0.1.0" });
  if (run) {
    server.registerTool(
      "run_vadalog",
      {
        title: "Run Vadalog",
        description:
          "Execute a Vadalog program on the connected Prometheux/Foundry account's engine and return " +
          "its output rows — this is the agent equivalent of the extension's Run button. Use it to run " +
          "a Vadalog program; do NOT look for a local Vadalog CLI or engine. Note: execution runs on the " +
          "configured engine and may read or write the program's data sources (e.g. @bind targets).",
        inputSchema: {
          program: z.string().describe("The full Vadalog program to execute."),
        },
      },
      async ({ program }) => {
        try {
          const result = await run(program);
          return { content: [{ type: "text" as const, text: formatRunResult(result) }] };
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          return { content: [{ type: "text" as const, text: `Run failed: ${message}` }], isError: true };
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
      },
    },
    async ({ query, context }) => {
      const { code, response, model, valid, validationError } = await generateValidatedVadalog(query, {
        context,
        validate,
      });
      if (!code) return { content: [{ type: "text" as const, text: response || "No Vadalog program was generated." }] };
      const status =
        valid === true
          ? " — validated on your engine"
          : valid === false
            ? ` — did not pass validation: ${validationError ?? "unknown error"}`
            : "";
      const text = `Generated Vadalog${model ? ` (via ${model})` : ""}${status}:\n\n\`\`\`vadalog\n${code}\n\`\`\``;
      return { content: [{ type: "text" as const, text }] };
    },
  );
  return server;
}

/**
 * Starts the in-process MCP server and registers it with Cursor. No-op where
 * Cursor's API is absent (plain VS Code uses the language-model tool instead).
 * One MCP session per `mcp-session-id`, so the client can reconnect cleanly.
 */
export async function registerVadalogMcp(
  context: vscode.ExtensionContext,
  validate?: ProgramValidator,
  run?: ProgramRunner,
): Promise<void> {
  const mcp = cursorMcp();
  if (!mcp?.registerServer) return;

  const transports = new Map<string, StreamableHTTPServerTransport>();

  async function handle(req: http.IncomingMessage, res: http.ServerResponse, raw: string): Promise<void> {
    let body: unknown;
    try {
      body = raw ? JSON.parse(raw) : undefined;
    } catch {
      body = undefined;
    }
    const header = req.headers["mcp-session-id"];
    const id = Array.isArray(header) ? header[0] : header;
    const existing = id ? transports.get(id) : undefined;

    let transport: StreamableHTTPServerTransport;
    if (existing) {
      transport = existing;
    } else {
      if (id || !isInitializeRequest(body)) {
        res.statusCode = 400;
        res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "No valid session" }, id: null }));
        return;
      }
      const created: StreamableHTTPServerTransport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (sid: string) => {
          transports.set(sid, created);
        },
      });
      created.onclose = () => {
        if (created.sessionId) transports.delete(created.sessionId);
      };
      await buildMcpServer(validate, run).connect(created);
      transport = created;
    }
    await transport.handleRequest(req, res, body);
  }

  const httpServer = http.createServer((req, res) => {
    if (!req.url?.startsWith("/mcp")) {
      res.statusCode = 404;
      res.end();
      return;
    }
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => void handle(req, res, raw));
  });

  // Bind the fixed port. If it is already in use, another window/activation is already serving
  // this MCP: reuse that URL and do not start — or later close — a server we do not own.
  const owned = await new Promise<boolean>((resolve) => {
    httpServer.once("error", (error: NodeJS.ErrnoException) => {
      if (error.code !== "EADDRINUSE") console.warn(`Prometheux: MCP server error: ${String(error)}`);
      resolve(false);
    });
    httpServer.listen(MCP_PORT, "127.0.0.1", () => resolve(true));
  });
  const url = `http://127.0.0.1:${MCP_PORT}/mcp`;

  try {
    // registerServer may return a Disposable, a Promise of one, or nothing. Only push a
    // REAL Disposable: pushing a non-disposable (or a Promise) breaks the extension's
    // deactivation ("a.dispose is not a function"), which leaves this HTTP server and the
    // stale registration behind on reload and makes the MCP connection flap.
    const registration = await Promise.resolve(mcp.registerServer({ name: SERVER_NAME, server: { url } }));
    if (isDisposable(registration)) context.subscriptions.push(registration);
  } catch (error) {
    // Non-fatal: if Cursor rejects programmatic registration the HTTP server is
    // simply unused; the Copilot path and a manual .cursor/mcp.json stay options.
    console.warn(`Prometheux: Cursor MCP registration failed: ${String(error)}`);
  }

  // Only tear down the server if this instance actually owns it (bound the port).
  if (owned) {
    context.subscriptions.push({
      dispose: () => {
        httpServer.close();
        for (const transport of transports.values()) void transport.close();
      },
    });
  }
}
