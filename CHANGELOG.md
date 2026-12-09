# Changelog

## Unreleased

- **Vadalog is checked while you type**, locally and without an account, by vadalog-lite
  (`vlite`): syntax errors at their exact position, arity mismatches, unbound head variables,
  variables used once and predicates that are always empty, a few milliseconds per check and
  without reading any bound data. Connectors, SQL/Cypher rule bodies and engine functions vlite
  doesn't have show as information; an unknown function is a warning. Settings:
  `prometheux.localCheck.enabled`, `prometheux.localCheck.vlitePath`. Needs `vlite` on PATH for
  now (bundling it in the extension comes next).
- **Live results**: each rule shows the rows it derives right above it, updated as you type
  (vadalog-lite in the background), with what your unsaved edits added and removed since the last
  save; click for the rows with the changes highlighted.
- **Scratch console**: ad-hoc rules next to a file, run live against everything it derives.
- **Pin results as expected**: one click saves a predicate's rows in `<file>.expected.json`; the
  live lens then shows ✓ or ✗ with the difference as you type, and every pinned predicate runs in the
  Test panel, failures shown as an expected-vs-actual diff.
- **Hover a predicate** for its live rows (count, changes since saved, first rows, links to all rows
  and to tracing them) and what defines it.
- **The local check reads the files a file uses**: a predicate defined in another workspace file
  (a graph function's input, an arity) no longer shows a false error; only the file's own findings
  are reported.
- **Graph view**: opposite edges with the same label are drawn once as a two-way line; labels keep
  their room at the edge. New sample: `samples/editor-tour/network/` (a European rail network).
- **Explore results**: filter and sort any table (column stats on hover), and view it as a bar
  chart or, for a relation, as a graph you can focus node by node.
- **Run Locally** (⚡, Cmd/Ctrl+Alt+Enter): a Vadalog file on vadalog-lite in milliseconds, no
  account or compute, results in the Results panel. Pulls in the workspace files that define the
  predicates it uses, asks for runtime `${parameters}` once, reads local CSV binds and writes
  nothing.
- **Why is this row here?** Rows of a local run have a **?**: it shows the row's derivation tree
  (rules, aggregates, facts, input rows) in a view next to Results, each step linked to its file and
  line, across the workspace files the run pulled in. Aggregates list the facts they were computed from when
  that is exact, so a company-control chain unfolds down to its input rows.
- **Why is this empty?** For a predicate without rows (from an empty table in Results, or the
  editor's context menu): each rule's steps with the rows that match after each one, the step where
  they run out, and the same analysis one level down when that step's predicate is empty too. On a
  predicate with rows (editor: Trace Rows Through Rules) it shows each rule's contribution and flags
  rules that never fire. Each step that loses rows lists the rows it dropped and why (a negation's
  blocking fact, explainable on click; a filter's failing values; a join's missing match), and each
  rule says it in a line: "342 of 350 kept · 8 dropped by ~exposed(C, _)".
- **Choose where ▶ runs, per file or folder**: a status bar item shows whether ▶ runs the open
  file locally or on the platform; click it to make this file, any folder it sits in, or the whole
  workspace always local or always platform. Rules live in the workspace settings (`prometheux.run.targets`, default
  `prometheux.run.defaultTarget` = platform, as before). A local run that meets engine-only syntax
  offers to run on the platform instead.
- **A bigger sample**: `samples/editor-tour/ownership/`, company control, money flows and a
  sanctions risk report over five related CSVs (8,500 rows).
- **Evaluate selection**: the rows any part of a rule body matches, from the context menu or the
  lightbulb, explainable row by row.
- **Quick fixes**: `_` for a single-use variable, the closest predicate / function / annotation for a
  misspelled one, and `Add @output` on any rule.
- **Go to Definition for predicates** (F12, Cmd/Ctrl+click, Peek): jumps to the rules, facts and
  `@bind` that define the predicate under the cursor, in the open file first and otherwise in the
  workspace's other `.vada` / `.vadalog` files. A tolerant scan, so it works while the file is
  half typed.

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
