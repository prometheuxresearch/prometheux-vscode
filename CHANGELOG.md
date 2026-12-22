# Changelog

## 0.2.10 — 2026-12-22

- **Vadalog runs without an account.** With no account active, ▶ / `Cmd/Ctrl+Shift+Enter` and
  validate-on-save use Prometheux's public Vadalog engine (`prometheux.publicEngine`, default
  `https://engine.onpx.ai`): inline facts and rules only, rate-limited, and the program is sent
  there. The status bar shows **Public engine**, the Results panel and the assistant's
  **Run Vadalog** tool name it, and an active account always takes over. Empty the setting to
  turn it off.

## 0.2.9 — 2026-12-17

- **Prometheux Cloud is at `platform.onpx.ai`.** An API key with no URL now connects to
  `https://platform.onpx.ai/jarvispy/<organization>/<username>`, the platform's address since it
  moved to GCP; accounts saved with `api.prometheux.ai` keep working and still count as Cloud.
- **A URL copied from the app's cURL snippets works.** A trailing `/api/v1` is dropped, since the
  SDK adds it.
- **A wrong URL says so.** When the URL answers with a web page (the app's address, or a user path
  the platform does not have), Test Connection and the Ontologies view report "No Prometheux API
  at this URL" instead of `Invalid JSON response from server`.
- **A just-added account stays active.** VS Code can briefly hand back an earlier version of the
  extension's stored state right after a write, so saving an account and choosing it could
  leave the previous account active. The accounts now read their own last write until storage
  agrees.

## 0.2.8 — 2026-12-12

- **Choose the model that generates Vadalog.** `prometheux.assistant.model` (or **Prometheux:
  Choose Vadalog Assistant Model**, which lists what the service offers) picks the model behind
  the **Generate Vadalog** tool, and the tool accepts a `model` per call. The service's default
  model needs nothing; every other model needs a Prometheux service key, set with **Prometheux:
  Set Vadalog Assistant Key** and kept in VS Code's secret storage. The Vadalog reference stays
  on the service whichever model answers. The standalone MCP server (`@pmtx/vadalog-mcp` 0.2.0)
  reads the same choice from `PROMETHEUX_ASSISTANT_MODEL` and `PROMETHEUX_ASSISTANT_KEY`.
- **The Vadalog tools connect in recent Cursor versions.** Cursor stopped sending the headers the
  extension registers its MCP server with, so the connection was refused and Cursor reported
  `Invalid OAuth error response`. The server's per-window secret is now part of its URL.

## 0.2.7 — 2026-12-09

- **`{{ONTOLOGY}}` in osdk binds runs on Foundry.** The bind completion writes the ontology as
  `{{ONTOLOGY}}`, but a run sent it as is and Foundry answered `OntologyNotFound`. Running,
  validating and analysing a file on a Foundry account now fill in the account's ontology, in the
  editor and in `run_vadalog`.
- **Run without applying Actions:** with `prometheux.foundry.applyOutputs` off, a run on a
  Foundry account returns the rows its output Actions would receive and changes nothing. It is on
  by default, as before.

## 0.2.6 — 2026-12-07

- **Works with the platform's project API again.** The platform serves projects under
  `/api/v1/projects` and no longer answers `/api/v1/ontologies`, which 0.2.5 still called. The
  extension now uses the `@pmtx/chain` SDK (0.2.0), which speaks the new API, and passes
  `--project` to `px plan` / `px apply`, so Apply and Show Local Changes need px 0.5.0 or later.
  Downloaded workspaces (`ontologies/<slug>/prometheux.yaml`) are unchanged.
- **Completion for Foundry osdk binds:** the target of `@bind("…", "osdk", "…", "")` lists the
  object types and actions of the workspace's Foundry ontology (`osdk-output/**/ontology-metadata.json`
  from `foundry generate-osdk`). Choosing one closes the bind and writes its `@schema`, and an
  action's `@output`; a blank predicate is named after the target. The `@bind osdk` snippet
  inserts the bind and opens the list.
- **Cursor's agent runs on the window's own account.** In 0.2.4 every window shared the MCP server
  of the first window opened (fixed port 51734), so `run_vadalog` and the validation in
  `generate_vadalog` used that window's active account, whichever window the agent was in. Each
  window now runs its own server on a port of its own (kept across reloads when free), registered
  with a per-window secret that every request must carry, and unregistered when the window closes.
- **Every Vadalog tool answer names its account:** "Ran on Acme (Palantir Foundry · …)", "Run
  failed on …", "validated on …", in Cursor (MCP) and Copilot alike, so a wrong target is visible at once.
- **Sign Out of px login:** the account detected from `px login` can be signed out of in the
  Accounts view. It deletes `~/.prometheux/config.json` (as `px logout` does) and can also revoke the
  token. `px login` / `px logout` in a terminal now update the list without a reload.

## 0.2.5 — 2026-12-07

- **Out of preview.**
- Clarified that the extension runs in **VS Code, Cursor and VSCodium** (name, description and docs).
- A standalone local MCP server (`@pmtx/vadalog-mcp`) is now available for MCP clients that are not
  VS Code / Cursor — Claude Code, Codex, and others — with the same `generate_vadalog` /
  `run_vadalog` tools over stdio. See [`mcp/`](mcp).

## 0.2.4 (preview) — 2026-12-04

- **MCP server no longer flaps / shows "Error" in Cursor:** the in-process MCP server now binds a
  fixed loopback port instead of a random one, so its URL stays stable across the extension's
  re-activations and across windows. Cursor no longer receives the same server under two different
  URLs (which it rendered as a connected → error red state); a second window/activation reuses the
  running server instead of starting a competing one.

## 0.2.3 (preview) — 2026-12-04

- **MCP connects on startup in Cursor:** the extension now activates on `onStartupFinished`, so its
  in-process MCP server (`generate_vadalog`, `run_vadalog`) registers with Cursor right after the
  window opens — you no longer have to open a `.vada` / `.vadalog` file first for the MCP to connect.
- **Fixed the MCP connection flapping / staying red in Cursor:** the Cursor MCP registration handle
  is now only tracked if it is a real disposable, so the extension deactivates cleanly on reload
  (no more `a.dispose is not a function`), its HTTP server is closed and the registration torn down
  — the server no longer lingers on a stale port.

## 0.2.2 (preview) — 2026-12-02

- **Code completion for Vadalog:** annotations (`@output`, `@bind`, `@qbind`, `@post`, …),
  aggregations (`msum`, `mcount`, …), built-in and namespaced functions (`math:`, `date:`,
  `string`, `collections:`, `struct:`, `llm:`, …), graph primitives (`#TC`, `#CC`, `#PR`, `#SSSP`,
  …) and the predicates defined in the open file. The suggestions follow the Prometheux Vadalog
  grammar reference.

## 0.2.1 (preview) — 2026-12-02

- **Run on a custom engine:** new `prometheux.assistant.runEndpoint` setting — when set, the
  **Run Vadalog** tool executes against a raw engine REST endpoint (e.g. a local dev engine)
  instead of the active account's engine.
- The README now documents the Vadalog AI assistant and its settings.

## 0.2.0 (preview) — 2026-12-02

### Vadalog AI assistant

- Generate Vadalog from natural language with an AI assistant, in both VS Code (GitHub Copilot)
  and Cursor. The Vadalog reference stays on the Prometheux service; only your request and the
  generated program are exchanged.
- **Copilot:** `Generate Vadalog` and `Run Vadalog` language-model tools the agent can call.
- **Cursor:** an MCP server (`generate_vadalog`, `run_vadalog`) registered automatically, plus a
  bundled rule so the agent reaches for it on its own.
- Generated programs are validated on the active account's engine and self-corrected; running a
  program executes on that engine and is always an explicit, approved action.
- New settings: `prometheux.assistant.url`, `prometheux.assistant.autoValidate`,
  `prometheux.assistant.maxFixAttempts`.

## 0.1.0 (preview) — 2026-11-17

The first public preview of Prometheux for VS Code: write Vadalog with full language support and
run it on Prometheux or on the Prometheux engine inside Palantir Foundry.

### Accounts

- Add as many accounts as you work with, on **Prometheux** (Cloud, self-hosted / BYOC, local
  development) or **Palantir Foundry**, from a form with **Test connection**.
- Switch the active account from the status bar or the **Accounts** view; the whole extension
  follows it. The choice is remembered per workspace.
- Tokens are kept in VS Code's secret storage (your OS keychain) and only ever sent to the
  account they belong to.
- Picks up `px login`, `JARVISPY_URL` / `PMTX_TOKEN` and `FOUNDRY_URL` / `FOUNDRY_TOKEN` /
  `FOUNDRY_ONTOLOGY` as ready-made accounts.

### Run Vadalog files

- **Files** in the Prometheux view shows your workspace with a ▶ on every `.vada` / `.vadalog`
  file; `Cmd/Ctrl+Shift+Enter` runs the file open in the editor.
- Select several files and folders and **Run Vadalog** to run them together as modules: a file
  that uses another's `@output` runs after it and reads the table it writes; independent files
  run at the same time on Foundry, one after another on Prometheux.
- Results open in the **Results** panel: a **Programs** table (status, order, timing, tables
  written) and the rows of every `@output`.
- Problems are reported before anything runs: a file without `@output`, an output in two files, a
  cycle, or an output that is read but never written.

### Prometheux platform (Prometheux accounts)

- **Platform** view: browse ontologies and concepts, open them as files, edit and save, create,
  rename and delete concepts, run them with live status and paged results. All six concept types:
  Logic (`.vada`), SQL, Cypher, Python, LLM (`.llm.md`, settings as front matter) and Context
  (`.context.yaml`), in the same formats as `px pull`.
- **Local → Ontologies**: download an ontology into the workspace (`px pull`), edit it as files in
  git, review the changes (`px plan`) and apply them back (`px apply`, with a snapshot first).
  Running a downloaded concept uses your local copies of the concepts it depends on.
- **Compute** selector in the status bar: see your compute pool machines, start or stop them,
  choose the one runs use.

### Palantir Foundry (Foundry accounts)

- Runs files on the Prometheux engine deployed in your Foundry, through its `runPX` /
  `analyzePX` / `validatePX` / `stopEvaluationPX` functions.

### Language support

- Syntax highlighting for Vadalog (`.vada` / `.vadalog`), with semantic highlighting on.
- Validation on save by the active account's own parser.

### Known limitations

- On Foundry, each file must finish within Foundry's 5-minute function limit.
- Tested on macOS and Linux.
