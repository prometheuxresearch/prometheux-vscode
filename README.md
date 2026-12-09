# Prometheux

Vadalog language support and Prometheux platform access, in **VS Code, Cursor and VSCodium**.

## Install

### From a marketplace

- **VS Code:** search **Prometheux** in the Extensions view (Marketplace id `prometheux.prometheux`).
- **Cursor:** search **Prometheux** in the Extensions panel — it is in Cursor's gallery (sourced from
  [Open VSX](https://open-vsx.org/extension/prometheux/prometheux)).
- **VSCodium and other Open VSX editors:** install it from
  [Open VSX](https://open-vsx.org/extension/prometheux/prometheux).

New versions reach Cursor's gallery a little after they are published; to get the very latest
immediately, install the `.vsix` manually (below).

### Manually from a `.vsix` (Cursor and VS Code)

Download the `.vsix` and install it from the file — `--install-extension` takes a **local path**,
not a URL. Replace `<version>` with the version you want (e.g. the latest on the
[Open VSX page](https://open-vsx.org/extension/prometheux/prometheux)):

```bash
curl -sL "https://open-vsx.org/api/prometheux/prometheux/<version>/file/prometheux.prometheux-<version>.vsix" -o prometheux.vsix
cursor --install-extension prometheux.vsix --force      # or: code --install-extension prometheux.vsix --force
```

You can also use the editor's UI: Extensions view → **…** menu → **Install from VSIX…**. Then reload:
`Cmd/Ctrl+Shift+P` → **Developer: Reload Window**. To uninstall: `cursor --uninstall-extension prometheux.prometheux`.

### From source

```bash
git clone https://github.com/prometheuxresearch/prometheux-vscode.git
cd prometheux-vscode
./install.sh
```

`install.sh` builds the extension and installs it into VS Code (or Cursor / VSCodium; pick one
with `EDITOR_CLI=cursor ./install.sh`). It needs Node.js 22+. Then reload the editor:
`Cmd/Ctrl+Shift+P` → **Developer: Reload Window**. To update later: `git pull && ./install.sh`.

Write [Vadalog](https://docs.prometheux.ai) with full language support and run it on
[Prometheux](https://www.prometheux.ai) (Cloud, self-hosted / BYOC or a local backend) or on the
Prometheux engine inside **Palantir Foundry**. Browse and edit the ontologies and concepts on your
Prometheux platform without leaving the editor.

> Feedback and bug reports: [GitHub issues](https://github.com/prometheuxresearch/prometheux-vscode/issues).

**Run Vadalog files, alone or several together.** Select files and folders in the Prometheux view
and run them: a file that uses another's `@output` runs after it and reads the table it wrote;
the Results panel shows the order, timing and rows.

![Running three Vadalog files together on Palantir Foundry](images/run-files.png)

**One extension, many accounts.** Add accounts for every Prometheux platform and Palantir Foundry
you work with and switch between them from the status bar.

![Adding a Palantir Foundry account](images/add-account.png)

![Switching accounts](images/switch-account.png)

## Getting started

After installing:

1. Open the **Prometheux** view in the activity bar and click **Add Prometheux Account** or **Add
   Palantir Foundry Account** (see [Accounts](#accounts) for what each needs).
2. Open a folder with `.vada` / `.vadalog` files, or create one with **New Vadalog File**.
3. Press ▶ next to a file in **Local → Files**, or `Cmd/Ctrl+Shift+Enter` in its editor.

The extension needs a [trusted workspace](https://code.visualstudio.com/docs/editor/workspace-trust):
it sends the workspace's programs to the account you connect.

## What's in the Prometheux view

The **Prometheux** view in the activity bar has two parts, one per way of working:

- **Platform**: the ontologies on your platform, live. Concepts open as
  `prometheux:/<ontology>/<concept>.vada`; saving the editor saves the concept, and
  `Cmd/Ctrl+Shift+Enter` runs it, with live status and paged results in the
  **Prometheux → Results** panel. New, rename and delete work too. This is the web app's editing
  loop, in your editor.
  Every concept type can be created and edited, each as a file in the same format `px pull`
  writes:

  | Type | File | Contents |
  | --- | --- | --- |
  | Logic | `.vada` | Vadalog rules |
  | SQL | `.sql` | the query |
  | Cypher | `.cypher` | the query |
  | Python | `.py` | a script whose `main(params)` returns the rows |
  | LLM | `.llm.md` | YAML front matter (`llmConfig`: `output_columns`, `provider`, `model`, …), then the prompt, with `{{concept}}` placeholders |
  | Context | `.context.yaml` | `contextMode: static` with `noteIds`, or `contextMode: dynamic` with `query`, `top_k`, `kinds` |
- **Local → Ontologies**: platform ontologies downloaded as files with **Download to Workspace**
  (the cloud icon on an ontology). The files are what `px pull` writes
  (`ontologies/<slug>/prometheux.yaml`, `concepts/*.vadalog`, …), so you can version them in git
  and push them back with **Apply to Platform** (the cloud-upload icon): it shows the `px plan`
  diff (concepts to create / update and the downstream re-runs) and, once you confirm, runs
  `px apply` for that ontology. px snapshots the ontology first, and concepts deleted locally are
  never deleted on the platform. **Show Changes** shows the diff only; **Update from Platform**
  pulls again. Saving a file in a downloaded ontology only changes the file; the first save
  reminds you to apply.
  Evaluating a concept file rebuilds the program the platform would run from its
  `.meta.yaml` files (`@param` / `@post` / `@mapping` / `@model`, input bindings, `@output`), and
  **your local files take priority**: concepts it depends on that are local Vadalog files are
  included from your files, recursively, with their data-source bindings. Only concepts with no
  local Vadalog body (SQL, Python, …) are read from their stored platform results. The concept's
  own output binding is left out, so a local evaluation never overwrites stored results. The
  assembled program is printed (credentials masked) in the **Prometheux** output channel.
- **Local → Files**: the workspace's files and folders, as in Explorer (`files.exclude` applies),
  with Vadalog actions: ▶ on a `.vada` / `.vadalog` file (or `Cmd/Ctrl+Shift+Enter` in its editor)
  sends the program to the active account's engine and shows its outputs. Select several files
  and folders (`Cmd/Ctrl`- or `Shift`-click) and right-click → **Run Vadalog** to run them together
  as modules. Nothing is saved on the platform. On a Palantir Foundry account this is the whole
  Local view; on a Prometheux account the downloaded **Ontologies** are listed above it. The
  extension adds nothing to VS Code's own Explorer.

Download, update and apply run the [px CLI](https://github.com/prometheuxresearch/prometheux-cli)
(`pipx install prometheux`, version 0.5.0 or later) with the extension's connection; set `prometheux.pxPath` if `px` is
not on your PATH. Everything else works without it.

- **Syntax highlighting** for Vadalog (`.vada` / `.vadalog`), with semantic highlighting on.
- **Code completion**: annotations, aggregations, built-in and namespaced functions, graph
  primitives (`#TC`, `#CC`, `#PR`, …) and the predicates defined in the open file, following the
  Prometheux Vadalog grammar reference.
- **Evaluate selection**: select part of a rule body (`price(X, Y, P1), flight(Y, Z, P2)`), or put
  the cursor on one item, and right-click → **Evaluate Selection** (or Cmd/Ctrl+.): the rows it
  matches on its own, one column per variable, in Results, with **?** to see why a combination
  matches.
- **Quick fixes** (Cmd/Ctrl+. or the lightbulb): replace a single-use variable with `_`; change a
  predicate defined nowhere to the closest one that exists (everywhere in the file's code, not in
  comments); change an unknown function or annotation to the closest real one; add `@output` for
  a rule's predicate.
- **Go to Definition** (F12, or Cmd/Ctrl+click) on a predicate: its rules, facts and `@bind`
  source in the open file, or in the workspace's other Vadalog files when the file doesn't define
  it (the concepts of a downloaded ontology). Works on files that don't parse yet, and from inside
  annotation strings such as `@output("reach")`.
- **Live results**: while you edit, the file runs on vadalog-lite in the background and each rule
  shows what it derives right above it: `reach · 6 rows · +2 −1 since saved`. Click it for the
  rows, with what your unsaved edits added (green) and removed (struck through) marked, changes
  first. "Since saved" compares with the same run on the file as saved on disk, so it survives a
  window reload; saving clears it. Off for a file whose run takes over 2 s or that needs the
  engine (a click turns it back on); `prometheux.live.enabled` turns it off everywhere.
- **Explore results** in the Results panel: filter rows as you type, click a column to sort (its
  header tooltip has distinct values and min/max), and switch a table to **Chart** (a bar per row
  for a numeric column, largest first, value at the tip, hover for details) or **Graph** (the first
  two columns as nodes, each row an edge; click a node to focus on its edges). Colors follow the
  editor theme.
- **Pin results as expected**: `📌 Expect these rows` next to a rule's live count saves its rows
  in `<file>.expected.json` (sorted, reviewable in a PR). From then on the lens shows `✓ as expected`
  or `✗ +2 −1 vs expected` while you type, with `Accept these rows` to take the new ones; its rows
  in Results are marked against the expected ones. Every pinned predicate is a test in VS Code's
  **Test panel**; a failure opens as an expected-vs-actual diff of the rows.
- **Hover a predicate** anywhere (a rule head or body, an `@output("…")`): its live row count and
  what changed since saved, its columns and first rows, links to show all rows or trace them through
  its rules, and what defines it (rules, facts or an input), each a link to its line.
- **Scratch console** (🧪 in the editor title): a side document whose rules run against everything
  the file derives, live, results in Results. Ask ad-hoc questions without touching the file.
- **Run Locally** (⚡ in the editor title, Cmd/Ctrl+Alt+Enter): runs the file on vadalog-lite in
  milliseconds, no account or compute, rows in the Results panel. Workspace files that define
  predicates the file uses are pulled in (their `@output`s left out), runtime `${parameters}` are
  asked for once and remembered, and nothing is written: `@output` binds are skipped. Local CSV
  binds are read; connectors and SQL/Cypher bodies need the engine (▶ Run).
- **Why is this row here?** After a local run, hover a row in Results and click its **?**: the
  **Why** view (next to Results) shows how it was derived, step by step: each
  rule, aggregate, fact and input row, with the file and line it comes from. Click a step to open
  it, in whichever workspace file it lives.
- **Why is this empty? / Trace Rows Through Rules.** On an empty table in Results, or by
  right-clicking any predicate in the editor: for each rule that defines it, how many rows match after each step of its body, and the
  step where that drops to zero (with how many the step matches on its own, to tell an empty input
  from a join or filter that removes everything). A step whose predicate is itself empty is followed
  down, so a typo three files away shows up. On a predicate that has rows it shows how they flow,
  and flags a rule that never fires. Under each step that loses rows, the rows it dropped (up to 20)
  and why: the fact that blocked a negation (click it to see why that fact holds), the values that
  failed a filter, or the match a join didn't find.
- **Local or platform, per file or folder**: ▶ Run follows each file's run target, shown in the
  status bar (`$(zap) Local` / `$(cloud) Platform`). Click it to always run this file, any folder
  it sits in, or every file in the workspace, locally or on the platform. The choices are rules in the workspace settings
  (`prometheux.run.targets`, e.g. `{ "scratch/**": "local", "reports/monthly.vada": "platform" }`):
  an exact path beats a folder, the longest pattern wins, and `prometheux.run.defaultTarget` covers
  the rest. Platform concepts always run on the platform. A local run that meets what only the
  engine runs offers to run it on the platform (once or always).
- **Try it all** with [`samples/editor-tour`](samples/editor-tour/README.md): good files that build
  on each other, and broken ones with one mistake each.
- **Foundry osdk binds**: in a workspace with a Foundry ontology (the `ontology-metadata.json`
  that `foundry generate-osdk` writes under `osdk-output/`), the target of
  `@bind("…", "osdk", "…", "")` completes with its object types and actions. Choosing one writes
  the `@schema` with every column (and an action's `@output`); keep the columns the rules use.
  `@bind osdk` inserts the bind and opens the list.
- **Compute**: the status bar shows the compute pool machine your runs use. Click it for the
  machine list with live status, pick one, or start / stop machines from the list. Before a run,
  a stopped machine is offered to start. Hidden on platforms without compute pools (e.g. local
  development).
- **Checked while you type**, together with the workspace files the file uses, locally and without an account, by
  [vadalog-lite](https://github.com/prometheuxresearch/vadalog-lite) (`vlite`): syntax errors,
  predicates used with different arities, unbound head variables, variables used once,
  predicates that are always empty. It reads no data. What only the engine runs (connectors such
  as `@qbind` or a database `@bind`, SQL and Cypher rule bodies, functions like `as_date`) is shown
  as information, not as an error. Needs `vlite` 0.1 with `vlite parse`: on your PATH or set
  `prometheux.localCheck.vlitePath`; without it the local check stays off.
- **Validation on save** by the platform's own validator.

## Accounts

Add an account for every platform you work with: Prometheux accounts (dev, staging, personal,
a customer's…) and Palantir Foundry accounts. **One account is active, and the whole extension
follows it**: the Platform view, the Local view, Run (▶ / `Cmd/Ctrl+Shift+Enter`), Run Vadalog on selections,
validation, notebooks and code lenses.

- **Add one**: **Prometheux: Add Account** (or `+` in the **Accounts** view). A form opens: pick
  the platform, fill in its fields, **Test connection**, **Save**.

  | Platform | URL | Token |
  | --- | --- | --- |
  | Prometheux Cloud | leave empty: worked out from the API key | API key (Settings → API keys) |
  | Prometheux self-hosted / BYOC | your platform's API URL (the SDKs' `JARVISPY_URL`) | API key from that platform |
  | Prometheux local development | `http://localhost:8000` | `devtoken` with `RUN_MODE=development` |
  | Palantir Foundry | e.g. `https://acme.palantirfoundry.com`, plus the ontology (RID or API name) the Prometheux functions are registered in | Foundry token (Account → Settings → Tokens) |

- **Switch**: click the account in the status bar, or **Use** in the Accounts view. The choice is
  kept per workspace (a repository can always open on its customer's account) and becomes the
  default for new windows.
- **Edit, test, delete** from the Accounts view.

Tokens are kept in the editor's secret storage (the OS keychain), never in settings; the account
list is in the extension's own storage. An account's token is only ever sent to that account's
URL: changing the URL asks for the token again.

Accounts are also **detected**: the `JARVISPY_URL` + `PMTX_TOKEN` environment variables,
`~/.prometheux/config.json` from `px login` (`PROMETHEUX_HOME` is honoured), and
`FOUNDRY_URL` + `FOUNDRY_TOKEN` + `FOUNDRY_ONTOLOGY`. They show up in the list and can be made
active, but are edited where they come from. The px login one has **Sign Out of px login**, which
deletes that file (signing the px CLI out too, like `px logout`) and can also revoke its token;
`px login` / `px logout` in a terminal update the list without a reload.

On a Foundry account the Platform view is hidden (Foundry has no ontologies or concepts to
browse) and the compute selector too; everything about local files works the same.

The single-connection versions' sign-ins (`prometheux.apiUrl`, `prometheux.foundry.*`) become
accounts automatically the first time this version starts.

## Palantir Foundry

When the Prometheux engine runs inside Palantir Foundry (as a compute module, with the
`runPX` / `analyzePX` / `validatePX` / `stopEvaluationPX` functions published to an ontology),
you can write Vadalog files locally and run them there.

1. **Prometheux: Add Account** → Palantir Foundry: your Foundry URL (e.g.
   `https://acme.palantirfoundry.com`), the ontology the functions are registered in (RID or API
   name), and a Foundry token (Account → Settings → Tokens). Make it the active account.
2. In the Prometheux view → Local → **Files**, ▶ runs a file (as does `Cmd/Ctrl+Shift+Enter` in
   its editor); select several files or folders and right-click → **Run Vadalog** to run them together.
3. The **Results** panel shows a **Programs** table (each file's status, what it ran after, the
   tables it writes, rows and time) and the rows of every `@output` that came back.

**Several files run as modules** (on Prometheux accounts too), like the platform runs concepts: each file is one program, run
by its own engine call. A file that uses another file's `@output` runs after it and reads the
table that file writes: its `@bind` (and `@model`) for that predicate is added to the reading
file, unless the file binds it itself. Files that don't use each other's outputs run at the same
time (at most `prometheux.run.maxParallel`; Prometheux accounts run them one at a time). A failed
file skips the files that read from it.
Before anything runs, a file without `@output`, an output in two files, a cycle, or an output read
but written nowhere is reported by file name. The order and the programs as sent are in the
**Prometheux** output channel.

Validation (on save and **Validate**) uses Foundry's parser on a Foundry account.

An `@output` written to a table (`@bind`) comes back without rows: its rows are in that table.
Each file must finish within Foundry's 5-minute function limit.

To try it, run the [`samples/foundry-modules`](samples/foundry-modules) folder: three independent
programs and a chain of four (one reading from two), with the expected results in its README.

## Vadalog AI assistant

Write Vadalog with an AI assistant, in both **VS Code** (GitHub Copilot) and **Cursor**. Describe
what you want in natural language and it returns a runnable Vadalog program, validated on your
engine. The Vadalog reference stays on the Prometheux service — only your request and the generated
program are exchanged.

- **VS Code (Copilot):** the agent can call the **Generate Vadalog** and **Run Vadalog**
  language-model tools (reference them with `#vadalog` / `#runVadalog`).
- **Cursor:** an MCP server (`generate_vadalog`, `run_vadalog`) is registered automatically, with a
  bundled rule so the agent reaches for it on its own — no setup. Each window runs its own, on the
  window's active account, and every answer names the account it ran on.
- **Any other MCP client (Claude Code, Codex, …):** the same two tools ship as a standalone local
  MCP server in [`mcp/`](mcp) (stdio), configured with a few environment variables. See
  [`mcp/README.md`](mcp/README.md).
- **Validated for you:** a generated program is validated on the active account's engine and the
  service self-corrects validation errors (validation only — no execution, no writes). **Running** a
  program executes on that engine and is always an explicit, approved action, like pressing ▶.
- Set `prometheux.assistant.runEndpoint` to run on a raw engine (e.g. a local dev engine) instead of
  the active account.

## Settings

| Setting | Default | |
| --- | --- | --- |
| `prometheux.run.mode` | `auto` | `single`, `auto` or `all`: how much of the dependency chain a run rebuilds. |
| `prometheux.results.pageSize` | `100` | Rows per page of concept results. |
| `prometheux.results.maxRows` | `1000` | Rows rendered per table for evaluated programs. |
| `prometheux.results.reveal` | `true` | Reveal the Results panel when a run starts. |
| `prometheux.validateOnSave` | `true` | Validate on the platform when saving. |
| `prometheux.run.defaultTarget` | `platform` | Where ▶ runs a workspace file no rule covers: `platform` or `local`. |
| `prometheux.run.targets` | `{}` | Where ▶ runs files, by path or glob: `{ "<path or glob>": "local" \| "platform" }`. |
| `prometheux.live.enabled` | `true` | Live results above each rule while you edit. |
| `prometheux.localCheck.enabled` | `true` | Check Vadalog while you type with vadalog-lite. |
| `prometheux.localCheck.vlitePath` | *(empty)* | The `vlite` binary; empty = the one shipped with the extension, else `vlite` on PATH. |
| `prometheux.pxPath` | `px` | The px CLI, for downloading ontologies. |
| `prometheux.run.maxParallel` | `4` | Most files running at once on a Foundry account (Prometheux runs them one at a time). |
| `prometheux.assistant.url` | `https://vadalog.onpx.ai` | The Vadalog AI service the assistant calls. |
| `prometheux.assistant.autoValidate` | `true` | Validate generated programs on your engine and self-correct. |
| `prometheux.assistant.maxFixAttempts` | `2` | Regeneration attempts to fix validation errors. |
| `prometheux.assistant.runEndpoint` | *(empty)* | Raw engine endpoint for **Run Vadalog**; empty = active account. |

## Known limitations

- **The platform stores concepts normalized.** On save, `@output` and `@bind` annotations become
  the concept's bindings and the body is stored without them (comments are not kept either), the
  same as in the Prometheux app. The editor reloads to what was stored. Bindings are shown in the
  concept tooltip and managed in the app.
- **Machine selection with an API key.** Runs send the selected machine like the web app does
  (`compute.machine_configs.id`), but the platform only honours it for requests that also carry a
  Supabase session. With an API key it uses your most recently started running machine, so the
  selection is exact when one machine is running. Databricks clusters are not in the selector yet.
- **Local evaluation of a downloaded concept runs its whole local chain in one program.** Helper
  predicates that clash between concepts are renamed, and a concept read through fewer columns
  than it has gets an adapter rule (the platform reads its stored table's leading columns). The
  upstream concepts' `@post` annotations do not apply, since nothing is materialized.

## Development

Requires Node.js 22+. The TypeScript SDK is not on npm yet, so it is vendored as a tarball in
`vendor/`; `npm run sdk:update` rebuilds it from `../prometheux-chain-ts`.

```bash
npm install
npm run build              # dist/ (extension, webviews)
npm run typecheck
npm test                   # unit tests: program assembly, run planning, accounts, concept formats
npm run test:integration   # real VS Code against JARVISPY_URL (default http://localhost:8000, devtoken);
                           # compute pool machines and px are faked (test/integration/fake*);
                           # PX_REAL=1 uses the real px CLI
npm run test:foundry       # accounts + Foundry in real VS Code against a fake Foundry (fakeFoundry.mjs), or
                           # against FOUNDRY_URL / FOUNDRY_TOKEN / FOUNDRY_ONTOLOGY when set
npm run package            # build/prometheux-<version>.vsix
```

Press `F5` in VS Code to launch an Extension Development Host.

### Releasing

CI (`.github/workflows/ci.yml`) runs the typecheck, the unit tests, the
accounts / Foundry suite in a real VS Code and packages a `.vsix` on every push. To publish:

1. Update `version` in `package.json` and add its section to `CHANGELOG.md`.
2. `git tag v<version> && git push origin v<version>`.

`.github/workflows/release.yml` then checks again and publishes to the Visual Studio Marketplace
(`VSCE_PAT` secret: an Azure DevOps token with the *Marketplace → Manage* scope for the
`prometheux` publisher) and Open VSX (`OVSX_PAT` secret, `prometheux` namespace), and attaches
the `.vsix` to a GitHub release.

The extension is versioned independently from the standalone MCP server in `mcp/`.

### Releasing the MCP server (`mcp/`, npm)

The standalone MCP server is published to npm as [`@pmtx/vadalog-mcp`](https://www.npmjs.com/package/@pmtx/vadalog-mcp)
(the `pmtx` npm org). To release a new version:

1. Make your change in `mcp/` and bump `version` in `mcp/package.json` (e.g. `0.1.0` → `0.1.1`).
2. `git commit` and `git push` to `main`.

`.github/workflows/mcp-publish.yml` runs on every push that touches `mcp/**`, but **publishes only
when that version is not already on npm** — so a push without a version bump is a no-op (it never
fails on "already published"). It needs the `NPM_TOKEN` repository secret (an npm **automation**
token with publish access to the `@pmtx` scope). You can also trigger it by hand from
*Actions → Publish MCP → Run workflow*.

To publish locally instead (needs `npm login` to the `pmtx` org): `cd mcp && npm publish --access public`
— `prepublishOnly` rebuilds `dist/` first. Check it before pushing with
`cd mcp && npm run typecheck && node build.mjs && npm publish --dry-run`.

Layout:

```
src/            extension (connection, explorer, concept file system, runner, results, validation)
src/accounts/   accounts: model, storage (secrets in SecretStorage), Accounts view, add / edit form
src/foundry/    Palantir Foundry client (execute-query API for the gateway's functions)
src/run/        running local files: platform backends, module planning (as the runProgramsPX Foundry function)
src/vadalog/    Vadalog AI assistant: generate / run tools, Copilot and Cursor MCP integration
mcp/            standalone local MCP server (stdio) for any client — Claude Code, Codex, Cursor, …
syntaxes/       TextMate grammars for Vadalog highlighting
test/           unit tests and the integration suite
```

## License

Copyright (c) 2026 Prometheux Limited. All rights reserved. This software is proprietary;
see [LICENSE](LICENSE).

