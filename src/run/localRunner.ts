// "Run Locally": the open Vadalog file on vadalog-lite, results in the Results
// panel. See localRun.ts for what gets run.
import * as vscode from "vscode";
import { tablesFromEvaluation } from "../results/model";
import type { ResultsView } from "../resultsView";
import { VliteUnavailable } from "../vadalog/localCheck";
import { vliteBinary } from "../vadalog/localDiagnostics";
import type { WorkspaceIndex } from "../vadalog/workspaceIndex";
import type { DerivationView } from "./derivationView";
import {
  assemble,
  explainLocal,
  factLiteral,
  LocalRunError,
  missingParams,
  runLocal,
  type SourceFile,
  type SourceSpan,
} from "./localRun";
import type { ResultTable } from "../results/model";
import { whyEmpty } from "./whyEmpty";
import { selectionProbe } from "./evaluateSelection";

/** What "why is this row here?" needs from the last local run. */
interface LastRun {
  bin: string;
  program: string;
  sources: SourceSpan[];
  params: Record<string, string>;
  tables: ResultTable[];
}

const LABEL = "vadalog-lite (local)";

function plural(n: number, word: string): string {
  return `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;
}

/** vlite's messages for what parses but only the engine runs. */
const ENGINE_ONLY = /Prometheux engine only|is not supported: vadalog-lite|unknown or unsupported function/;

export class LocalRunner {
  private running: AbortController | undefined;
  /** Runs the document on the active account's platform; offered when a local run can't. */
  runOnPlatform?: (document: vscode.TextDocument) => Promise<void>;
  /** Shows "why is this row here?" trees; rows are explainable when set. */
  derivations?: DerivationView;
  private last: LastRun | undefined;

  constructor(
    private readonly extensionPath: string,
    private readonly index: WorkspaceIndex,
    private readonly results: ResultsView,
    private readonly output: vscode.OutputChannel,
    /** Remembers the last value of each `${param}` in this workspace. */
    private readonly state: vscode.Memento,
  ) {}

  /** A value for each runtime parameter, asked for once and prefilled next time; undefined if cancelled. */
  private async askParams(names: string[]): Promise<Record<string, string> | undefined> {
    const saved = this.state.get<Record<string, string>>("prometheux.localRun.params", {});
    const values: Record<string, string> = {};
    for (const name of names) {
      const value = await vscode.window.showInputBox({
        title: "Run Locally",
        prompt: `Value for \${${name}} (a number, #T / #F, or text)`,
        value: saved[name] ?? "",
        ignoreFocusOut: true,
      });
      if (value === undefined) return undefined;
      values[name] = value;
    }
    await this.state.update("prometheux.localRun.params", { ...saved, ...values });
    return values;
  }

  /** The `${param}` values remembered for this workspace (from earlier runs). */
  savedParams(): Record<string, string> {
    return this.state.get<Record<string, string>>("prometheux.localRun.params", {});
  }

  /**
   * Show tables from a local program in Results, with "why is this row here?" and "why is this
   * empty?" on them (used by live results and the scratch console).
   */
  async present(
    title: string,
    subtitle: string,
    tables: ResultTable[],
    context: { bin: string; program: string; sources: SourceSpan[]; params: Record<string, string> },
  ): Promise<void> {
    this.last = { ...context, tables };
    const onExplain = this.derivations ? (table: string, row: number) => void this.explain(table, row) : undefined;
    const onWhyEmpty = this.derivations ? (table: string) => void this.whyEmptyOfLast(table) : undefined;
    await this.results.show({ type: "tables", title, subtitle, tables, explainable: !!onExplain }, undefined, onExplain, onWhyEmpty);
  }

  /** The program to run for a document (with the workspace files it needs) and its parameter values. */
  private async prepare(document: vscode.TextDocument, bin: string, signal?: AbortSignal) {
    const entry: SourceFile = { label: vscode.workspace.asRelativePath(document.uri), path: document.uri.fsPath, text: document.getText() };
    const definers = async (name: string): Promise<SourceFile[]> =>
      (await this.index.files(document.uri))
        .filter((file) => file.uri.scheme === "file" && file.definitions.some((d) => d.name === name))
        .map((file) => ({ label: vscode.workspace.asRelativePath(file.uri), path: file.uri.fsPath, text: file.text }));
    const assembly = await assemble(bin, entry, definers, signal);
    const params = await this.askParams(missingParams(assembly.program));
    return params && { assembly, params };
  }

  /** Evaluate the selected part of a rule body (or the body item under the cursor) on its own. */
  async evaluateSelection(editor = vscode.window.activeTextEditor): Promise<void> {
    const document = editor?.document;
    if (!editor || !document || document.languageId !== "vadalog") {
      vscode.window.showInformationMessage("Select part of a rule body in a Vadalog file to evaluate it.");
      return;
    }
    let probe;
    try {
      probe = selectionProbe(document.getText(), document.offsetAt(editor.selection.start), document.offsetAt(editor.selection.end));
    } catch (error) {
      vscode.window.showInformationMessage(error instanceof Error ? error.message : String(error));
      return;
    }
    const bin = vliteBinary(this.extensionPath);
    const where = `${vscode.workspace.asRelativePath(document.uri)}:${editor.selection.start.line + 1}`;
    const title = `selection · ${where}`;
    try {
      const prepared = await this.prepare(document, bin);
      if (!prepared) return;
      const program = `${prepared.assembly.program}\n\n% ---- evaluate selection ----\n${probe.rule}\n@output("${probe.name}").\n`;
      const maxRows = vscode.workspace.getConfiguration("prometheux").get<number>("results.maxRows", 1000);
      const started = Date.now();
      const run = await runLocal(bin, program, maxRows, undefined, prepared.params);
      const table = tablesFromEvaluation(run.evaluation).find((t) => t.name === probe.name) ?? { name: probe.name, columns: probe.columns, rows: [] };
      const count = run.counts[probe.name] ?? 0;
      const capped = run.truncated.includes(probe.name) ? ` · first ${maxRows.toLocaleString()}` : "";
      const subtitle = `${plural(count, "row")} match ${probe.items.join(", ")} · ${LABEL} · ${Date.now() - started} ms${capped}`;
      await this.present(title, subtitle, [table], { bin, program, sources: prepared.assembly.sources, params: prepared.params });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await this.results.show({ type: "error", title, message: `${LABEL}: ${message}` });
    }
  }

  /** "Why is this empty?" for an empty table of the last local run. */
  async whyEmptyOfLast(predicate: string): Promise<void> {
    const last = this.last;
    if (!last || !this.derivations) return;
    await this.showWhyEmpty(last.bin, last.program, last.sources, predicate, last.params);
  }

  /** "Why is this empty?" for a predicate of a document (the word under the cursor by default). */
  async whyEmpty(predicate?: string, uri?: vscode.Uri): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    const document = uri ? await vscode.workspace.openTextDocument(uri) : editor?.document;
    if (!document || document.languageId !== "vadalog" || !this.derivations) {
      vscode.window.showInformationMessage("Open a Vadalog file and put the cursor on a predicate.");
      return;
    }
    let name = predicate;
    if (!name && editor?.document === document) {
      const range = document.getWordRangeAtPosition(editor.selection.active, /[a-z][A-Za-z0-9_]*/);
      name = range && document.getText(range);
    }
    if (!name) {
      vscode.window.showInformationMessage("Put the cursor on a predicate to trace its rows through its rules.");
      return;
    }
    const bin = vliteBinary(this.extensionPath);
    try {
      const prepared = await this.prepare(document, bin);
      if (!prepared) return;
      await this.showWhyEmpty(bin, prepared.assembly.program, prepared.assembly.sources, name, prepared.params);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      vscode.window.showErrorMessage(`Why is ${name} empty? ${message}`);
    }
  }

  /** The program the Why view last analysed, to explain a fact from it on click. */
  private analysed: { bin: string; program: string; sources: SourceSpan[]; params: Record<string, string> } | undefined;

  /** Why a fact holds, in the program last analysed (e.g. a negation's blocking fact). */
  async explainFact(fact: string): Promise<void> {
    const context = this.analysed;
    if (!context || !this.derivations) return;
    try {
      const tree = await explainLocal(context.bin, context.program, fact, context.params);
      await this.derivations.show(tree, context.sources);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      vscode.window.showErrorMessage(`Why does ${fact} hold? ${message}`);
    }
  }

  private async showWhyEmpty(bin: string, program: string, sources: SourceSpan[], predicate: string, params: Record<string, string>) {
    this.analysed = { bin, program, sources, params };
    try {
      const why = await whyEmpty(bin, program, predicate, params);
      await this.derivations?.showWhyEmpty(why, sources);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.output.appendLine(`✖ why is ${predicate} empty: ${message}`);
      vscode.window.showErrorMessage(`Why is ${predicate} empty? ${message}`);
    }
  }

  /** "Why is this row here?" for a row of the last local run. */
  async explain(tableName: string, rowIndex: number): Promise<void> {
    const last = this.last;
    const table = last?.tables.find((t) => t.name === tableName);
    const row = table?.rows[rowIndex];
    if (!last || !table || !row || !this.derivations) return;
    const fact = factLiteral(table.name, row, table.types);
    if (!fact) {
      vscode.window.showInformationMessage("This row has a value that can't be written as a fact (a labelled null), so it can't be explained yet.");
      return;
    }
    try {
      const tree = await explainLocal(last.bin, last.program, fact, last.params);
      await this.derivations.show(tree, last.sources);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.output.appendLine(`✖ explain ${fact}: ${message}`);
      vscode.window.showErrorMessage(`Why is ${fact} here? ${message}`);
    }
  }

  async run(uri?: vscode.Uri): Promise<void> {
    const target = uri ?? vscode.window.activeTextEditor?.document.uri;
    const document = target && (await vscode.workspace.openTextDocument(target));
    if (!document || document.languageId !== "vadalog") {
      vscode.window.showInformationMessage("Open a Vadalog file to run it locally.");
      return;
    }
    this.running?.abort();
    const abort = new AbortController();
    this.running = abort;

    const title = vscode.workspace.asRelativePath(document.uri);
    const bin = vliteBinary(this.extensionPath);
    const maxRows = vscode.workspace.getConfiguration("prometheux").get<number>("results.maxRows", 1000);

    await this.results.show({ type: "loading", title });
    try {
      const started = Date.now();
      const prepared = await this.prepare(document, bin, abort.signal);
      if (!prepared) {
        await this.results.show({ type: "error", title, message: "Run cancelled: a parameter had no value." });
        return;
      }
      const { assembly, params } = prepared;
      const run = await runLocal(bin, assembly.program, maxRows, abort.signal, params);
      if (abort.signal.aborted) return;
      const wall = Date.now() - started;

      const tables = tablesFromEvaluation(run.evaluation);
      const rows = Object.values(run.counts).reduce((a, b) => a + b, 0);
      const parts = [`on ${LABEL}`, `${wall} ms`, plural(rows, "row")];
      if (assembly.included.length) parts.push(`with ${assembly.included.join(", ")}`);
      if (run.truncated.length) parts.push(`first ${maxRows.toLocaleString()} rows of ${run.truncated.join(", ")}`);
      if (assembly.undefined.length) parts.push(`defined nowhere (empty): ${assembly.undefined.join(", ")}`);
      this.last = { bin, program: assembly.program, sources: assembly.sources, params, tables };
      const onExplain = this.derivations ? (table: string, row: number) => void this.explain(table, row) : undefined;
      const onWhyEmpty = this.derivations ? (table: string) => void this.whyEmptyOfLast(table) : undefined;
      if (!tables.length) {
        // Nothing derived: say why instead of an empty panel.
        const why = /@output\s*\(/.test(assembly.program)
          ? "The @output predicates have no rows."
          : "This file has no @output and its rules derive nothing (facts and inputs alone are not shown). Run a file that uses them.";
        await this.results.show({ type: "tables", title, subtitle: `${parts.join(" · ")} · ${why}`, tables: [] });
      } else {
        await this.results.show(
          { type: "tables", title, subtitle: parts.join(" · "), tables, explainable: !!onExplain },
          undefined,
          onExplain,
          onWhyEmpty,
        );
      }

      this.output.appendLine(`⚡ Ran ${title} locally in ${wall} ms (${plural(rows, "row")})`);
      for (const file of assembly.included) this.output.appendLine(`   with ${file}`);
      for (const warning of run.warnings) this.output.appendLine(`   warning: ${warning}`);
    } catch (error) {
      if (abort.signal.aborted) return;
      if (error instanceof VliteUnavailable) {
        const message = `Running locally needs vadalog-lite (vlite): ${error.message}. Install it or set prometheux.localCheck.vlitePath.`;
        await this.results.show({ type: "error", title, message });
        const choice = await vscode.window.showErrorMessage(message, "Open Settings");
        if (choice) await vscode.commands.executeCommand("workbench.action.openSettings", "prometheux.localCheck.vlitePath");
        return;
      }
      let message = error instanceof Error ? error.message : String(error);
      // Positions inside the file itself (it comes first in the assembled program).
      if (error instanceof LocalRunError && error.line && error.line <= document.lineCount) {
        message = `line ${error.line}${error.col ? `, column ${error.col}` : ""}: ${message}`;
      }
      this.output.appendLine(`✖ ${title} (local): ${message}`);
      await this.results.show({ type: "error", title, message: `${LABEL}: ${message}` });
      if (this.runOnPlatform && ENGINE_ONLY.test(message)) {
        const choice = await vscode.window.showWarningMessage(
          `${title} uses what only the engine runs (${message}).`,
          "Run on Platform",
          "Always Run on Platform",
        );
        if (choice === "Always Run on Platform") {
          const config = vscode.workspace.getConfiguration("prometheux", document.uri);
          const rules = { ...config.get<Record<string, string>>("run.targets", {}), [title]: "platform" };
          const where = vscode.workspace.workspaceFolders ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
          await config.update("run.targets", rules, where);
        }
        if (choice) await this.runOnPlatform(document);
      }
    } finally {
      if (this.running === abort) this.running = undefined;
    }
  }
}
