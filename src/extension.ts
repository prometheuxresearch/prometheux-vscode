import { Prometheux } from "@pmtx/chain";
import * as vscode from "vscode";
import { AccountEditor } from "./accounts/accountEditor";
import { AccountItem, AccountsView } from "./accounts/accountsView";
import { AccountManager, pxCliConfigPath } from "./accounts/manager";
import { describeAccount, PLATFORM_LABELS } from "./accounts/model";
import { testAccount } from "./accounts/testAccount";
import { ComputeManager } from "./compute";
import { ConceptFileSystem } from "./conceptFileSystem";
import { CONCEPT_KINDS, conceptTemplate } from "./conceptFormats";
import { ConceptStore, conceptUri, parseUri, SCHEME } from "./concepts";
import { ConnectionManager } from "./connection";
import { ConceptItem, OntologyExplorer, OntologyItem } from "./explorer";
import { localCommands } from "./localCommands";
import { isVadalogFile, LocalExplorer, type LocalOntologyItem } from "./localExplorer";
import { prepareProgram } from "./localProgram";
import { LocalSync } from "./localSync";
import { ResultsView } from "./resultsView";
import { Runner } from "./runner";
import { type Backend, FoundryBackend, PrometheuxBackend } from "./run/backend";
import { FilesRunner } from "./run/filesRunner";
import { PlatformValidator } from "./validation";
import { type AssistantBackend, runViaEngineRest } from "./vadalog/assistant";
import { registerVadalogCompletion } from "./vadalog/completion";
import { LocalVadalogCheck } from "./vadalog/localDiagnostics";
import { VadalogDefinitionProvider } from "./vadalog/definitions";
import { WorkspaceIndex } from "./vadalog/workspaceIndex";
import { LocalRunner } from "./run/localRunner";
import { DerivationView } from "./run/derivationView";
import { LiveResults } from "./run/liveResults";
import { ExpectationTests } from "./run/expectationTests";
import { VadalogHoverProvider } from "./vadalog/hover";
import { VadalogQuickFixes } from "./vadalog/quickFixes";
import { RunTargetStatus, runTargetOf } from "./run/runTargetStatus";
import { registerCursorRules } from "./vadalog/cursorPlugin";
import { registerVadalogMcp } from "./vadalog/mcp";
import { registerOsdkBindCompletion } from "./vadalog/osdkCompletion";
import { registerVadalogTool } from "./vadalog/tool";

const CONCEPT_NAME = /^[a-z][A-Za-z0-9_]*$/;


function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Wraps a command so failures (e.g. not signed in) surface as one error message. */
function command(id: string, handler: (...args: never[]) => unknown): vscode.Disposable {
  return vscode.commands.registerCommand(id, async (...args: never[]) => {
    try {
      return await handler(...args);
    } catch (error) {
      const message = errorMessage(error);
      if (message.startsWith("Not connected")) {
        const choice = await vscode.window.showErrorMessage(message, "Add Account", "Switch Account");
        if (choice === "Add Account") await vscode.commands.executeCommand("prometheux.addAccount");
        if (choice === "Switch Account") await vscode.commands.executeCommand("prometheux.switchAccount");
      } else {
        vscode.window.showErrorMessage(`Prometheux: ${message}`);
      }
    }
  });
}

/** Returned by `activate`; only the integration tests use it. */
export interface ExtensionApi {
  results: ResultsView;
  /** Local runs and their "why is this row here?" trees (used by the integration tests). */
  localRunner: LocalRunner;
  derivations: DerivationView;
  live: LiveResults;
  expectations: ExpectationTests;
  accounts: AccountManager;
  accountEditor: AccountEditor;
  /** The extension's storage, so tests can seed what an older version left behind. */
  storage: { secrets: vscode.SecretStorage; globalState: vscode.Memento };
  computes: ComputeManager;
  local: LocalExplorer;
  sync: LocalSync;
}

export async function activate(context: vscode.ExtensionContext): Promise<ExtensionApi> {
  const output = vscode.window.createOutputChannel("Prometheux");
  const accounts = new AccountManager(context.secrets, context.globalState, context.workspaceState);
  const accountEditor = new AccountEditor(accounts, context.extensionUri);
  const connections = new ConnectionManager(accounts);
  const store = new ConceptStore(connections);
  const explorer = new OntologyExplorer(connections, store);
  const local = new LocalExplorer();
  const results = new ResultsView(context.extensionUri);
  const computes = new ComputeManager(connections, context.globalState, output);
  const runner = new Runner(connections, store, results, output, computes);
  runner.prepareProgram = (uri, text) => prepareProgram(uri, text, local, output);
  const sync = new LocalSync(connections, store, local, output);
  const validator = new PlatformValidator(connections, store);
  const vadalogIndex = new WorkspaceIndex();
  const localRunner = new LocalRunner(context.extensionPath, vadalogIndex, results, output, context.workspaceState);
  const runTargets = new RunTargetStatus();
  context.subscriptions.push(runTargets);
  // A local run that meets what only the engine runs (SQL, connectors) offers the platform instead.
  localRunner.runOnPlatform = async (document) => runner.evaluateDocument(document);
  const derivations = new DerivationView();
  localRunner.derivations = derivations;
  const live = new LiveResults(context.extensionPath, vadalogIndex, localRunner, output);
  const expectations = new ExpectationTests(context.extensionPath, vadalogIndex, localRunner, live.onDidPin);
  context.subscriptions.push(derivations, live, new VadalogHoverProvider(vadalogIndex, live), expectations, new VadalogQuickFixes(vadalogIndex));
  const accountsView = new AccountsView(accounts);
  const onFoundry = () => accounts.active?.account.platform === "foundry";
  // Downloaded ontologies are a Prometheux thing: the Local view lists them on Prometheux accounts.
  local.showOntologies = () => !onFoundry();

  /** The active account's platform, for running local files. */
  const backend = (): Backend => {
    const active = accounts.active;
    if (active?.account.platform === "foundry") {
      const { url, ontology, functionSuffix } = active.account;
      return new FoundryBackend({ url, token: active.token, ontology: ontology ?? "", functionSuffix });
    }
    if (active?.account.platform === "prometheux") {
      return new PrometheuxBackend(connections.requireClient(), () => computes.compute());
    }
    throw new Error("Not connected: add an account (Prometheux: Add Account) or switch to one.");
  };
  const files = new FilesRunner(
    backend,
    async (b) => (b.platform === "prometheux" ? computes.ensureReady() : true),
    results,
    output,
  );
  // Local files run where the active account is; on Prometheux a single file keeps the runner's
  // own path (a downloaded concept gets its binds and upstream concepts).
  runner.route = async (uri) => {
    if (!onFoundry() || uri.scheme !== "file" || !isVadalogFile(uri)) return false;
    await files.run([uri]);
    return true;
  };
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  status.command = "prometheux.switchAccount";
  const updateStatus = () => {
    const active = accounts.active?.account;
    status.text = active
      ? `$(${active.platform === "foundry" ? "cloud" : "account"}) ${active.name} · ${active.platform === "foundry" ? "Foundry" : "Prometheux"}`
      : "$(account) Prometheux: Add Account";
    status.tooltip = active ? `${active.name}: ${describeAccount(active)}\nClick to switch account.` : "No account yet. Click to add one.";
    status.show();
  };

  context.subscriptions.push(
    output,
    accounts,
    accountsView,
    connections,
    files,
    accounts.onDidChange(() => {
      updateStatus();
      local.refresh();
    }),
    vscode.window.createTreeView("prometheux.accounts", { treeDataProvider: accountsView }),
    vscode.workspace.onDidSaveTextDocument((document) => {
      const enabled = vscode.workspace.getConfiguration("prometheux").get<boolean>("validateOnSave", true);
      if (enabled && onFoundry() && isVadalogFile(document.uri)) void files.validate(document).catch(() => undefined);
    }),
    computes,
    store,
    explorer,
    validator,
    status,
    connections.onDidChange(() => {
      store.invalidate();
      updateStatus();
    }),
    vscode.workspace.registerFileSystemProvider(SCHEME, new ConceptFileSystem(connections, store, computes), {
      isCaseSensitive: true,
    }),
    local,
    sync,
    vscode.window.createTreeView("prometheux.ontologies", { treeDataProvider: explorer, showCollapseAll: true }),
    vscode.window.createTreeView("prometheux.local", { treeDataProvider: local, showCollapseAll: true, canSelectMany: true }),
    vscode.window.registerWebviewViewProvider(ResultsView.viewType, results, {
      webviewOptions: { retainContextWhenHidden: true },
    }),

    command("prometheux.addAccount", (platform?: "prometheux" | "foundry") => accountEditor.open(undefined, platform)),
    command("prometheux.signIn", () => accountEditor.open()),
    command("prometheux.editAccount", async (item?: AccountItem) => {
      const account = item?.account ?? (await pickAccount(accounts, "Edit which account?", true));
      if (account) accountEditor.open(account);
    }),
    command("prometheux.useAccount", async (item?: AccountItem) => {
      const account = item?.account ?? (await pickAccount(accounts, "Use which account?"));
      if (account) await accounts.use(account.id);
    }),
    command("prometheux.deleteAccount", async (item?: AccountItem) => {
      const account = item?.account ?? (await pickAccount(accounts, "Delete which account?", true));
      if (!account) return;
      const confirm = await vscode.window.showWarningMessage(
        `Delete the account '${account.name}'?`,
        { modal: true, detail: `${describeAccount(account)}. Its token is removed from VS Code's secret storage. Nothing changes on the platform.` },
        "Delete",
      );
      if (confirm === "Delete") await accounts.remove(account.id);
    }),
    command("prometheux.signOutPxLogin", async () => {
      const account = accounts.all.find((entry) => entry.source === "px-cli");
      if (!account) {
        vscode.window.showInformationMessage("Not signed in with px login.");
        return;
      }
      const revoke = "Sign Out and Revoke Token";
      const choice = await vscode.window.showWarningMessage(
        `Sign out of px login (${describeAccount(account)})?`,
        {
          modal: true,
          detail:
            `Deletes ${pxCliConfigPath()}, which signs the px CLI out too (same as px logout). ` +
            `"Sign Out" leaves the token valid on the platform; "${revoke}" also revokes it, so anything else using it stops working.`,
        },
        "Sign Out",
        revoke,
      );
      if (!choice) return;
      if (choice === revoke && account.token) {
        const token = account.token;
        await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: "Revoking the px login token…" }, () =>
          new Prometheux({ token, baseUrl: account.url, maxRetries: 0 }).tokens.revokeCurrent(),
        );
      }
      const active = await accounts.signOutPxLogin();
      vscode.window.showInformationMessage(
        `Signed out of px login${choice === revoke ? " and revoked its token" : ""}.${active ? ` Active account: ${active.account.name}.` : ""}`,
      );
    }),
    command("prometheux.testAccount", async (item?: AccountItem) => {
      const account = item?.account ?? accounts.active?.account;
      if (!account) return;
      const token = await accounts.token(account);
      if (!token) throw new Error(`'${account.name}' has no saved token: edit it and enter the token again.`);
      const message = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: `Testing '${account.name}'…` },
        () => testAccount(account, token),
      );
      vscode.window.showInformationMessage(`${account.name}: ${message}`);
    }),
    command("prometheux.switchAccount", async () => {
      const activeId = accounts.active?.account.id;
      const items: (vscode.QuickPickItem & { id: string })[] = [
        ...accounts.all.map((account) => ({
          label: `${account.id === activeId ? "$(pass-filled)" : account.platform === "foundry" ? "$(cloud)" : "$(account)"} ${account.name}`,
          description: describeAccount(account),
          detail: account.source === "stored" ? undefined : account.source === "px-cli" ? "from px login" : "from environment variables",
          id: account.id,
        })),
        { label: "", kind: vscode.QuickPickItemKind.Separator, id: "" },
        { label: "$(add) Add Account…", id: "add" },
        { label: "$(list-unordered) Manage Accounts", id: "manage" },
      ];
      const picked = await vscode.window.showQuickPick(items, { title: "Switch account", placeHolder: "The whole extension follows the active account" });
      if (!picked) return;
      if (picked.id === "add") accountEditor.open();
      else if (picked.id === "manage") await vscode.commands.executeCommand("prometheux.accounts.focus");
      else await accounts.use(picked.id);
    }),
    command("prometheux.refresh", () => explorer.refresh()),
    command("prometheux.selectCompute", () => computes.pick()),

    command("prometheux.newOntology", async () => {
      const client = connections.requireClient();
      const name = await vscode.window.showInputBox({ title: "New ontology", prompt: "Name" });
      if (!name) return;
      const description = await vscode.window.showInputBox({ title: "New ontology", prompt: "Description (optional)" });
      if (description === undefined) return;
      await client.projects.save({ name, description });
      explorer.refresh();
    }),

    command("prometheux.newConcept", async (item?: OntologyItem) => {
      const ontologyId = item?.ontology.id ?? (await pickOntology(store));
      if (!ontologyId) return;
      const name = await vscode.window.showInputBox({
        title: "New concept",
        prompt: "Concept (predicate) name",
        validateInput: (value) =>
          CONCEPT_NAME.test(value) ? undefined : "Start with a lowercase letter; use letters, digits and _.",
      });
      if (!name) return;
      if (await store.findConcept(ontologyId, name)) {
        throw new Error(`Concept '${name}' already exists in this ontology.`);
      }
      const type = await vscode.window.showQuickPick(
        CONCEPT_KINDS.map((entry) => ({ label: entry.label, description: `.${entry.suffix}`, detail: entry.detail, id: entry.kind })),
        { title: "Concept type" },
      );
      if (!type) return;
      const uri = conceptUri(ontologyId, name, type.id);
      await vscode.workspace.fs.writeFile(uri, new TextEncoder().encode(conceptTemplate(type.id, name)));
      await vscode.window.showTextDocument(uri);
    }),

    command("prometheux.openConcept", async () => {
      const ontologyId = await pickOntology(store);
      if (!ontologyId) return;
      const concepts = await store.listConcepts(ontologyId);
      const picked = await vscode.window.showQuickPick(
        concepts.map((concept) => ({
          label: concept.predicate_name,
          description: concept.concept_type,
          detail: concept.description ?? undefined,
          concept,
        })),
        { title: "Open concept", matchOnDetail: true },
      );
      if (picked) {
        await vscode.window.showTextDocument(
          conceptUri(ontologyId, picked.concept.predicate_name, picked.concept.concept_type),
        );
      }
    }),

    command("prometheux.runConcept", async (target?: ConceptItem | vscode.Uri) => {
      const uri = target instanceof ConceptItem ? target.uri : (target ?? vscode.window.activeTextEditor?.document.uri);
      const concept = uri?.scheme === SCHEME ? parseUri(uri).concept : undefined;
      if (!concept) {
        vscode.window.showInformationMessage("Select a concept to run.");
        return;
      }
      const open = vscode.workspace.textDocuments.find((document) => document.uri.toString() === uri?.toString());
      if (open?.isDirty && !(await open.save())) return;
      await runner.runConcept(concept);
    }),
    // ▶ follows the file's run target (status bar): locally on vadalog-lite or on the platform.
    command("prometheux.run", () => {
      const document = vscode.window.activeTextEditor?.document;
      if (document?.languageId === "vadalog" && runTargetOf(document.uri).target === "local") return localRunner.run(document.uri);
      return runner.runActiveEditor();
    }),
    command("prometheux.live.show", (uri: vscode.Uri, name: string) => live.show(uri, name)),
    command("prometheux.live.resume", (uri: vscode.Uri) => live.resume(uri)),
    command("prometheux.evaluateSelection", () => localRunner.evaluateSelection()),
    command("prometheux.expect.pin", (uri: vscode.Uri, name: string) => live.pin(uri, name)),
    command("prometheux.openScratch", (uri?: unknown) => live.openScratch(uri instanceof vscode.Uri ? uri : undefined)),
    command("prometheux.explainFact", (fact?: unknown) => (typeof fact === "string" ? localRunner.explainFact(fact) : undefined)),
    command("prometheux.whyEmpty", (predicate?: unknown) => localRunner.whyEmpty(typeof predicate === "string" ? predicate : undefined)),
    command("prometheux.chooseRunTarget", (uri?: vscode.Uri) => runTargets.choose(uri instanceof vscode.Uri ? uri : undefined)),
    // From the editor (title button, Cmd/Ctrl+Alt+Enter) or the Local view.
    command("prometheux.runLocally", (target?: Runnable) => localRunner.run(target ? runnableUri(target) : undefined)),
    command("prometheux.showResults", async (item?: ConceptItem) => {
      if (!item) return;
      const title = `${item.concept.predicate_name} · ${await store.ontologyName(item.ontologyId)}`;
      const concept = parseUri(item.uri).concept;
      if (concept) await runner.showConceptPage(concept, title, 1);
    }),
    command("prometheux.validate", async () => {
      const document = vscode.window.activeTextEditor?.document;
      if (!document) return;
      if (onFoundry() && isVadalogFile(document.uri)) await files.validate(document, true);
      else await validator.validate(document);
    }),
    // From the Local view (one item, or the whole selection) or the command palette (the editor).
    command("prometheux.runFiles", async (target?: Runnable, selected?: Runnable[]) => {
      const targets = (selected?.length ? selected : target ? [target] : [])
        .map(runnableUri)
        .filter((uri): uri is vscode.Uri => uri !== undefined);
      const active = vscode.window.activeTextEditor?.document;
      if (targets.length === 0 && active?.uri.scheme === "file") targets.push(active.uri);
      if (targets.length === 0) {
        vscode.window.showInformationMessage("Choose Vadalog files or a folder to run.");
        return;
      }
      const [only] = targets;
      if (targets.length === 1 && only && isVadalogFile(only)) {
        await runner.evaluateDocument(await vscode.workspace.openTextDocument(only));
      } else {
        await files.run(targets);
      }
    }),
    command("prometheux.deleteConcept", async (item?: ConceptItem) => {
      if (!item) return;
      const confirm = await vscode.window.showWarningMessage(
        `Delete concept '${item.concept.predicate_name}' from the platform?`,
        { modal: true, detail: "Concepts that depend on it may stop working." },
        "Delete",
      );
      if (confirm === "Delete") await vscode.workspace.fs.delete(item.uri);
    }),
    command("prometheux.openOntologyAsFolder", async (item?: OntologyItem) => {
      const ontologyId = item?.ontology.id ?? (await pickOntology(store));
      if (!ontologyId) return;
      const uri = vscode.Uri.from({ scheme: SCHEME, path: `/${ontologyId}` });
      const name = `${await store.ontologyName(ontologyId)} (Prometheux)`;
      const index = vscode.workspace.workspaceFolders?.length ?? 0;
      vscode.workspace.updateWorkspaceFolders(index, 0, { uri, name });
    }),
    command("prometheux.showOutput", () => output.show()),
    ...localCommands({ connections, store, local, runner, output }).map(([id, handler]) => command(id, handler)),
    command("prometheux.applyToPlatform", (item?: LocalOntologyItem) => item && sync.applyWithConfirmation(item.ontology)),
    command("prometheux.showLocalChanges", (item?: LocalOntologyItem) => item && sync.showChanges(item.ontology)),
  );

  // Vadalog AI: generate Vadalog from the remote service and validate it on the
  // active account's engine (validation only — no execution, no writes; running a
  // program stays an explicit, user-confirmed action). Exposed to Copilot as a
  // language-model tool and to Cursor's agent as an in-process MCP server.
  // Optional override: run on a raw engine REST endpoint that is not an account.
  const runEndpoint = () => vscode.workspace.getConfiguration("prometheux").get<string>("assistant.runEndpoint")?.trim();
  const accountLabel = () => {
    const active = accounts.active?.account;
    return active ? `${active.name} (${describeAccount(active)})` : "no account (none is active)";
  };
  const assistantBackend: AssistantBackend = {
    validate: async (program) => backend().validate(program),
    // Running IS user-gated: each tool call is approved by the user (the agent
    // equivalent of pressing Run), and it executes on the active account's engine.
    run: async (program) => {
      const endpoint = runEndpoint();
      if (endpoint) return runViaEngineRest(endpoint, program);
      const evaluation = await backend().run(program);
      return {
        resultSet: evaluation.resultSet as Record<string, unknown[][]> | undefined,
        columnNames: evaluation.columnNames as Record<string, string[]> | undefined,
      };
    },
    runTarget: () => {
      const endpoint = runEndpoint();
      return endpoint ? `the engine at ${endpoint} (prometheux.assistant.runEndpoint)` : accountLabel();
    },
    validateTarget: accountLabel,
  };
  registerVadalogTool(context, assistantBackend);
  void registerVadalogMcp(context, assistantBackend).catch((error) =>
    output.appendLine(`Vadalog MCP server not started: ${errorMessage(error)}`),
  );
  // In Cursor, ship a bundled rule so its agent reaches for the tool on its own.
  registerCursorRules(context);

  registerVadalogCompletion(context);
  registerOsdkBindCompletion(context);
  context.subscriptions.push(
    vadalogIndex,
    new LocalVadalogCheck(context.extensionPath, output, vadalogIndex),
    new VadalogDefinitionProvider(vadalogIndex),
  );

  await accounts.reload();
  await connections.reload();
  updateStatus();
  return {
    results,
    localRunner,
    derivations,
    live,
    expectations,
    computes,
    local,
    sync,
    accounts,
    accountEditor,
    storage: { secrets: context.secrets, globalState: context.globalState },
  };
}

/** What Run Vadalog can be given: a URI, or a Local view item. */
type Runnable = vscode.Uri | { uri?: vscode.Uri; resourceUri?: vscode.Uri };

function runnableUri(target: Runnable): vscode.Uri | undefined {
  return target instanceof vscode.Uri ? target : (target.uri ?? target.resourceUri);
}

async function pickAccount(accounts: AccountManager, title: string, storedOnly = false) {
  const choices = accounts.all.filter((account) => !storedOnly || account.source === "stored");
  const picked = await vscode.window.showQuickPick(
    choices.map((account) => ({ label: account.name, description: `${PLATFORM_LABELS[account.platform]} · ${account.url}`, account })),
    { title },
  );
  return picked?.account;
}

async function pickOntology(store: ConceptStore): Promise<string | undefined> {
  const ontologies = await store.listOntologies();
  const picked = await vscode.window.showQuickPick(
    ontologies.map((ontology) => ({ label: ontology.name, description: ontology.id, detail: ontology.description, ontology })),
    { title: "Choose an ontology", matchOnDescription: true },
  );
  return picked?.ontology.id;
}

export function deactivate(): void {
  // Nothing to clean up beyond the disposables registered on the context.
}
