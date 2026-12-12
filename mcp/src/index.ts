// Standalone local MCP server for Vadalog (Prometheux). Runs over stdio, so ANY MCP client can use
// it — Cursor (via .cursor/mcp.json), Claude Code, Codex, Windsurf, Zed, … — not just the VS Code /
// Cursor extension. It exposes the same two tools the extension registers:
//   generate_vadalog  — natural language → runnable Vadalog, via the remote service (a service key
//                       only for a model other than the service's default)
//   run_vadalog       — execute on your engine (Foundry or a raw engine REST endpoint)
// Configuration is entirely through environment variables (see README). IMPORTANT: stdout is the
// MCP JSON-RPC channel — all logging must go to stderr (console.error), never console.log.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { generateVadalog } from "./generate";
import { resolveEngine } from "./engine";

const ASSISTANT_URL = process.env.PROMETHEUX_ASSISTANT_URL?.trim() || "https://vadalog.onpx.ai";
const ASSISTANT_MODEL = process.env.PROMETHEUX_ASSISTANT_MODEL?.trim() || undefined;
const ASSISTANT_KEY = process.env.PROMETHEUX_ASSISTANT_KEY?.trim() || undefined;

async function main(): Promise<void> {
  const engine = resolveEngine(process.env);
  const server = new McpServer({ name: "prometheux-vadalog", version: "0.2.0" });

  server.registerTool(
    "generate_vadalog",
    {
      title: "Generate Vadalog",
      description:
        "Generate or fix a runnable Vadalog (Prometheux) program. ALWAYS call this tool for ANY " +
        "request that involves writing, fixing, completing, translating, or scaffolding Vadalog — " +
        "including edits to .vada or .vadalog files — instead of writing Vadalog yourself. " +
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
    async ({ query, context, model: requestedModel }) => {
      try {
        const { code, response, model, valid, validationError } = await generateVadalog(ASSISTANT_URL, query, {
          context,
          model: requestedModel?.trim() || ASSISTANT_MODEL,
          key: ASSISTANT_KEY,
          validate: engine?.validate,
        });
        if (!code) {
          return { content: [{ type: "text" as const, text: response || "No Vadalog program was generated." }] };
        }
        const status =
          valid === true
            ? " — validated on your engine"
            : valid === false
              ? ` — did not pass validation: ${validationError ?? "unknown error"}`
              : "";
        const text = `Generated Vadalog${model ? ` (via ${model})` : ""}${status}:\n\n\`\`\`vadalog\n${code}\n\`\`\``;
        return { content: [{ type: "text" as const, text }] };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { content: [{ type: "text" as const, text: `Generation failed: ${message}` }], isError: true };
      }
    },
  );

  // run_vadalog is only offered when an engine is configured; otherwise the agent would try to run
  // with nowhere to run. generate_vadalog stays available regardless.
  if (engine?.run) {
    const run = engine.run;
    server.registerTool(
      "run_vadalog",
      {
        title: "Run Vadalog",
        description:
          "Execute a Vadalog program on the configured Prometheux engine and return its output rows " +
          "— the agent equivalent of the extension's Run button. Use it to run a Vadalog program; do " +
          "NOT look for a local Vadalog CLI. Execution runs on the configured engine and may read or " +
          "write the program's data sources (e.g. @bind targets).",
        inputSchema: {
          program: z.string().describe("The full Vadalog program to execute."),
        },
      },
      async ({ program }) => {
        try {
          return { content: [{ type: "text" as const, text: await run(program) }] };
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          return { content: [{ type: "text" as const, text: `Run failed: ${message}` }], isError: true };
        }
      },
    );
  }

  await server.connect(new StdioServerTransport());
  console.error(
    `prometheux-vadalog MCP ready. Tools: generate_vadalog` +
      (engine?.run ? `, run_vadalog (${engine.label}).` : " (run_vadalog disabled: set FOUNDRY_* or PROMETHEUX_ENGINE_URL)."),
  );
}

main().catch((error) => {
  console.error(`prometheux-vadalog MCP failed to start: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
