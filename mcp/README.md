# @pmtx/vadalog-mcp

A standalone, local **MCP server** for Vadalog (Prometheux). It runs over **stdio**, so any MCP
client can use it — **Cursor**, **Claude Code**, **Codex**, Windsurf, Zed, … — not only the VS Code
/ Cursor extension. It exposes the same two tools the extension provides:

- **`generate_vadalog`** — natural language → a runnable, dialect-correct Vadalog program. Uses the
  Prometheux Vadalog AI service (`vadalog.onpx.ai`); only your request and the generated program
  cross the wire. **No credentials required** for the service's default model; the others need a
  Prometheux service key (see below).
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
| `PROMETHEUX_ASSISTANT_MODEL` | optional | The model `generate_vadalog` uses, e.g. `anthropic:claude-opus-5-5`; default: the service's default model |
| `PROMETHEUX_ASSISTANT_KEY` | optional | A Prometheux service key (`pxv_…`), needed for any model other than the service's default |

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

### Choose the generation model

`generate_vadalog` uses the service's default model unless told otherwise. The service lists the
models it offers at `GET https://vadalog.onpx.ai/api/models`. To use another one, add
`PROMETHEUX_ASSISTANT_MODEL` and the service key Prometheux gave you as `PROMETHEUX_ASSISTANT_KEY`
to the server's `env`; an agent can also pass `model` to a single `generate_vadalog` call. The
Vadalog reference stays on the service whichever model answers.

## Requirements

Node.js 18+ (for `npx`). `stdout` is the MCP JSON-RPC channel; the server logs only to `stderr`.

## License

Copyright (c) 2026 Prometheux Limited. All rights reserved. Proprietary; see [LICENSE](LICENSE).
