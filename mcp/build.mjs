// Bundles the standalone MCP server into dist/index.js (one self-contained Node CJS file, so
// `npx @prometheux/vadalog-mcp` needs no install-time dependencies). Usage: node build.mjs
// Resolves @modelcontextprotocol/sdk / zod and the reused ../../src/foundry/client from the
// repository's node_modules and sources.
import { chmodSync, rmSync } from "node:fs";
import * as esbuild from "esbuild";

rmSync("dist", { recursive: true, force: true });

await esbuild.build({
  entryPoints: ["src/index.ts"],
  outfile: "dist/index.js",
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node18",
  banner: { js: "#!/usr/bin/env node" },
  logLevel: "info",
});

chmodSync("dist/index.js", 0o755);
console.log("Built mcp/dist/index.js");
