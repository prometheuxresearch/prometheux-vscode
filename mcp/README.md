# @pmtx/vadalog-mcp

A standalone, local **MCP server** for Vadalog (Prometheux). It runs over **stdio**, so any MCP
client can use it — **Cursor**, **Claude Code**, **Codex**, Windsurf, Zed, … — not only the VS Code
/ Cursor extension. It exposes the same two tools the extension provides:

- **`generate_vadalog`** — natural language → a runnable, dialect-correct Vadalog program. Uses the
  Prometheux Vadalog AI service (`vadalog.onpx.ai`); only your request and the generated program
  cross the wire. **No credentials required.**
- **`run_vadalog`** — execute a program on your engine and return its output rows. Offered only when
  an engine is configured (see below); otherwise just `generate_vadalog` is available.

## Configure an engine (for `run_vadalog`)

The server has no editor "account", so the engine is set through environment variables. Two ways:

| Variable | For | Meaning |
| --- | --- | --- |
| `FOUNDRY_URL` | Foundry | Your Foundry stack, e.g. `https://acme.palantirfoundry.com` |
| `FOUNDRY_TOKEN` | Foundry | A Foundry token (Account → Settings → Tokens) |
| `FOUNDRY_ONTOLOGY` | Foundry | The ontology (RID or API name) the Prometheux `runPX` / `validatePX` functions are registered in |
| `FOUNDRY_FUNCTION_SUFFIX` | Foundry (optional) | Function suffix, default `PX` |
| `PROMETHEUX_ENGINE_URL` | raw engine | A px engine REST base URL (its `/evaluateWithParams`), e.g. `http://localhost:8080` |
| `PROMETHEUX_ASSISTANT_URL` | optional | Generation service base URL, default `https://vadalog.onpx.ai` |

When the Prometheux engine runs **inside your Foundry** (as a compute module), set the three
`FOUNDRY_*` variables — `run_vadalog` then calls Foundry's execute-query API (`runPX`), and
`generate_vadalog` validates on that same Foundry engine (`validatePX`). `generate_vadalog` works
with no engine at all.

## Use it in an MCP client

### Cursor — `~/.cursor/mcp.json` (or a project `.cursor/mcp.json`)

```json
{
  "mcpServers": {
    "prometheux-vadalog": {
      "command": "npx",
      "args": ["-y", "@pmtx/vadalog-mcp"],
      "env": {
        "FOUNDRY_URL": "https://acme.palantirfoundry.com",
        "FOUNDRY_TOKEN": "<token>",
        "FOUNDRY_ONTOLOGY": "ri.ontology.main.ontology.xxxx"
      }
    }
  }
}
```

### Claude Code

```bash
claude mcp add prometheux-vadalog \
  --env FOUNDRY_URL=https://acme.palantirfoundry.com \
  --env FOUNDRY_TOKEN=<token> \
  --env FOUNDRY_ONTOLOGY=ri.ontology.main.ontology.xxxx \
  -- npx -y @pmtx/vadalog-mcp
```

### Codex — `~/.codex/config.toml`

```toml
[mcp_servers.prometheux-vadalog]
command = "npx"
args = ["-y", "@pmtx/vadalog-mcp"]
env = { FOUNDRY_URL = "https://acme.palantirfoundry.com", FOUNDRY_TOKEN = "<token>", FOUNDRY_ONTOLOGY = "ri.ontology.main.ontology.xxxx" }
```

Leave the `env` out entirely to get `generate_vadalog` only (no engine needed).

## Run from source (until it is published to npm)

```bash
git clone https://github.com/prometheuxresearch/prometheux-vscode.git
cd prometheux-vscode && npm install
cd mcp && node build.mjs          # builds dist/index.js
```

Then point your client at the built file instead of `npx`:

```json
{
  "mcpServers": {
    "prometheux-vadalog": {
      "command": "node",
      "args": ["/absolute/path/to/prometheux-vscode/mcp/dist/index.js"],
      "env": { "FOUNDRY_URL": "…", "FOUNDRY_TOKEN": "…", "FOUNDRY_ONTOLOGY": "…" }
    }
  }
}
```

Requires Node.js 18+. `stdout` is the MCP JSON-RPC channel; the server logs only to `stderr`.

## License

Copyright (c) 2026 Prometheux Limited. All rights reserved. Proprietary; see [LICENSE](LICENSE).
