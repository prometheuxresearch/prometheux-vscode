// Live results: while you edit a Vadalog file, it runs on vadalog-lite in the
// background and each rule shows what it derives right above it ("reach · 6
// rows · +2 −1 since saved"). Click it for the rows, with what your unsaved
// edits added and removed highlighted. A scratch document next to the file
// runs ad-hoc rules against everything the file derives, live, without
// touching the file.
import * as fs from "node:fs";
import * as vscode from "vscode";
import type { ResultTable } from "../results/model";
import { VliteUnavailable } from "../vadalog/localCheck";
import { vliteBinary } from "../vadalog/localDiagnostics";
import { predicateDefinitions } from "../vadalog/symbols";
import type { WorkspaceIndex } from "../vadalog/workspaceIndex";
import { MAX_PINNED_ROWS, readExpectations, verdict, writeExpectation, type ExpectationsFile } from "./expectations";
import { diffLabel, diffRows } from "./liveDiff";
import { assemble, LocalRunError, missingParams, runLocal, type SourceFile, type SourceSpan } from "./localRun";
import type { LocalRunner } from "./localRunner";

const DELAY_MS = 300;
/** Slower than this, live results stop for the file (a click turns them back on). */
const SLOW_MS = 2_000;
const ENGINE_ONLY = /Prometheux engine only|is not supported: vadalog-lite|unknown or unsupported function/;

interface Snapshot {
  counts: Record<string, number>;
  rows: Record<string, unknown[][]>;
  columns: Record<string, string[]>;
  types: Record<string, string[]>;
  truncated: Set<string>;
  ms: number;
  context: { bin: string; program: string; sources: SourceSpan[]; params: Record<string, string> };
}

interface FileState {
  latest?: Snapshot;
  /** The results of the file as saved on disk, while the editor has unsaved edits: what "since saved" compares with. */
  baseline?: Snapshot;
  /** The saved text `baseline` was computed from. */
  baselineText?: string;
  /** Why the latest edit has no results (an error, a missing parameter). The last results stay. */
  problem?: string;
  /** Why live results are off for this file (too slow, engine-only parts). */
  off?: string;
  /** The rows pinned for this file's predicates (`<name>.expected.json`). */
  expected?: ExpectationsFile;
}

const plural = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;

function settings(): vscode.WorkspaceConfiguration {
  return vscode.workspace.getConfiguration("prometheux.live");
}

export class LiveResults implements vscode.CodeLensProvider, vscode.Disposable {
  private readonly states = new Map<string, FileState>();
  /** Scratch documents: their uri → the file they run against. */
  private readonly scratch = new Map<string, vscode.Uri>();
  private readonly pending = new Map<string, { timer: NodeJS.Timeout; abort: AbortController }>();
  private readonly lensesChanged = new vscode.EventEmitter<void>();
  private readonly pinned = new vscode.EventEmitter<vscode.Uri>();
  /** Expectations were pinned, accepted or removed for a file. */
  readonly onDidPin = this.pinned.event;
  readonly onDidChangeCodeLenses = this.lensesChanged.event;
  private readonly subscriptions: vscode.Disposable[];

  constructor(
    private readonly extensionPath: string,
    private readonly index: WorkspaceIndex,
    private readonly runner: LocalRunner,
    private readonly output: vscode.OutputChannel,
  ) {
    this.subscriptions = [
      this.lensesChanged,
      this.pinned,
      vscode.languages.registerCodeLensProvider({ language: "vadalog" }, this),
      vscode.workspace.onDidChangeTextDocument((e) => this.changed(e.document)),
      vscode.workspace.onDidSaveTextDocument((document) => this.schedule(document, 0)),
      vscode.window.onDidChangeVisibleTextEditors(() => this.scheduleVisible()),
      vscode.workspace.onDidCloseTextDocument((document) => this.forget(document.uri)),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (!e.affectsConfiguration("prometheux.live")) return;
        this.lensesChanged.fire();
        this.scheduleVisible();
      }),
    ];
    this.scheduleVisible();
  }

  private enabled(): boolean {
    return settings().get<boolean>("enabled", true);
  }

  /** A predicate's live rows for a document, with what changed since saved (for hovers). */
  predicate(
    uri: vscode.Uri,
    name: string,
  ): { count: number; rows: unknown[][]; columns: string[]; types?: string[]; change: string; ms: number; truncated: boolean } | undefined {
    const state = this.states.get(uri.toString());
    const latest = state?.latest;
    if (!state || !latest || !(name in latest.counts)) return undefined;
    return {
      count: latest.counts[name],
      rows: latest.rows[name] ?? [],
      columns: latest.columns[name] ?? [],
      types: latest.types[name],
      change: this.scratch.has(uri.toString()) ? "" : this.change(state, name),
      ms: latest.ms,
      truncated: latest.truncated.has(name),
    };
  }

  /** Why live results are missing for a document, if they are. */
  status(uri: vscode.Uri): string | undefined {
    const state = this.states.get(uri.toString());
    if (!this.enabled()) return "live results are off (prometheux.live.enabled)";
    if (!state) return "live results start when the file is shown";
    return state.off ? `live results are off: ${state.off}` : state.problem ? `live results paused: ${state.problem}` : undefined;
  }

  /** The results currently shown for a document (used by the integration tests). */
  current(uri: vscode.Uri): { counts: Record<string, number>; problem?: string; off?: string } | undefined {
    const state = this.states.get(uri.toString());
    return state && { counts: state.latest?.counts ?? {}, problem: state.problem, off: state.off };
  }

  // ── Scheduling ─────────────────────────────────────────────────────────────

  private changed(document: vscode.TextDocument): void {
    if (document.languageId !== "vadalog") return;
    this.schedule(document, DELAY_MS);
    // Other visible files may use what this one defines (runs pull them in): they change with it.
    for (const editor of vscode.window.visibleTextEditors) {
      if (editor.document !== document) this.schedule(editor.document, DELAY_MS);
    }
    // A scratch document runs against this file: it changes with it.
    for (const [scratchUri, base] of this.scratch) {
      if (base.toString() !== document.uri.toString()) continue;
      const scratchDoc = vscode.workspace.textDocuments.find((d) => d.uri.toString() === scratchUri);
      if (scratchDoc) this.schedule(scratchDoc, DELAY_MS);
    }
  }

  private scheduleVisible(): void {
    for (const editor of vscode.window.visibleTextEditors) this.schedule(editor.document, 0);
  }

  private schedule(document: vscode.TextDocument, delay: number): void {
    if (document.languageId !== "vadalog" || !this.enabled()) return;
    const isScratch = this.scratch.has(document.uri.toString());
    if (!isScratch && document.uri.scheme !== "file") return;
    if (!vscode.window.visibleTextEditors.some((e) => e.document === document)) return;
    if (this.states.get(document.uri.toString())?.off) return;
    const key = document.uri.toString();
    this.cancel(key);
    const abort = new AbortController();
    const timer = setTimeout(() => void this.run(document, abort.signal), delay);
    this.pending.set(key, { timer, abort });
  }

  private cancel(key: string): void {
    const previous = this.pending.get(key);
    if (!previous) return;
    clearTimeout(previous.timer);
    previous.abort.abort();
    this.pending.delete(key);
  }

  private forget(uri: vscode.Uri): void {
    const key = uri.toString();
    this.cancel(key);
    this.states.delete(key);
    this.scratch.delete(key);
  }

  // ── Running ────────────────────────────────────────────────────────────────

  private async run(document: vscode.TextDocument, signal: AbortSignal): Promise<void> {
    const key = document.uri.toString();
    const state = this.states.get(key) ?? {};
    this.states.set(key, state);
    const base = this.scratch.get(key);
    const entryDoc = base ? await vscode.workspace.openTextDocument(base) : document;
    const bin = vliteBinary(this.extensionPath);
    const entry: SourceFile = { label: vscode.workspace.asRelativePath(entryDoc.uri), path: entryDoc.uri.fsPath, text: entryDoc.getText() };
    const definers = async (name: string): Promise<SourceFile[]> =>
      (await this.index.files(entryDoc.uri))
        .filter((f) => f.uri.scheme === "file" && f.definitions.some((d) => d.name === name))
        .map((f) => ({ label: vscode.workspace.asRelativePath(f.uri), path: f.uri.fsPath, text: f.text }));
    // Enough rows to compare every pinned predicate exactly.
    if (!base) state.expected = readExpectations(document.uri.fsPath);
    const pinnedMost = Math.max(0, ...Object.values(state.expected?.predicates ?? {}).map((e) => e.rows.length + 1));
    const maxRows = Math.max(vscode.workspace.getConfiguration("prometheux").get<number>("results.maxRows", 1000), pinnedMost);
    /** Run the file with `text` as its content; undefined when a parameter has no value. */
    const snapshot = async (text: string): Promise<Snapshot | undefined> => {
      const assembly = await assemble(bin, { ...entry, text }, definers, signal);
      const program = base ? `${assembly.program}\n\n% ---- scratch ----\n${document.getText()}` : assembly.program;
      const saved = this.runner.savedParams();
      const missing = missingParams(program).filter((name) => !(name in saved));
      if (missing.length) {
        state.problem = `needs a value for ${missing.map((m) => `\${${m}}`).join(", ")}: run the file once with ⚡ to give it`;
        return undefined;
      }
      const params = Object.fromEntries(missingParams(program).map((name) => [name, saved[name]]));
      const run = await runLocal(bin, program, maxRows, signal, params, true);
      return {
        counts: run.counts,
        rows: run.evaluation.resultSet as Record<string, unknown[][]>,
        columns: run.evaluation.columnNames ?? {},
        types: run.evaluation.types ?? {},
        truncated: new Set(run.truncated),
        ms: run.ms,
        context: { bin, program, sources: assembly.sources, params },
      };
    };
    try {
      const latest = await snapshot(entry.text);
      if (!latest || signal.aborted) return;
      state.latest = latest;
      state.problem = undefined;
      // "Since saved": with unsaved edits, the same run on the file as saved on disk (re-run only
      // after a save). Without unsaved edits there is nothing to compare. A scratch has no saved file.
      if (base || !document.isDirty) {
        state.baseline = undefined;
        state.baselineText = undefined;
      } else {
        let savedText: string | undefined;
        try {
          savedText = fs.readFileSync(document.uri.fsPath, "utf8");
        } catch {
          savedText = undefined; // never saved: nothing to compare with
        }
        if (savedText === undefined) state.baseline = undefined;
        else if (savedText !== state.baselineText) {
          state.baseline = await snapshot(savedText).catch(() => undefined);
          state.baselineText = savedText;
        }
      }
      if (latest.ms > SLOW_MS) state.off = `a run takes ${(latest.ms / 1000).toFixed(1)} s`;
      if (base) await this.presentScratch(document, latest);
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof VliteUnavailable) {
        state.off = "vadalog-lite (vlite) is not available";
        return;
      }
      const message = error instanceof Error ? error.message : String(error);
      if (ENGINE_ONLY.test(message)) state.off = "the file uses what only the engine runs";
      else {
        const at = error instanceof LocalRunError && error.line && error.line <= document.lineCount ? `line ${error.line}: ` : "";
        state.problem = `${at}${message}`;
      }
    } finally {
      this.lensesChanged.fire();
    }
  }

  // ── Lenses ─────────────────────────────────────────────────────────────────

  provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[] {
    if (!this.enabled()) return [];
    const state = this.states.get(document.uri.toString());
    if (!state) return [];
    const top = new vscode.Range(0, 0, 0, 0);
    if (state.off) {
      return [
        new vscode.CodeLens(top, {
          title: `$(debug-pause) Live results off: ${state.off}`,
          command: "prometheux.live.resume",
          arguments: [document.uri],
          tooltip: "Click to try live results again for this file",
        }),
      ];
    }
    const lenses: vscode.CodeLens[] = [];
    if (state.problem) {
      lenses.push(new vscode.CodeLens(top, { title: `$(warning) Live results paused: ${state.problem}`, command: "" }));
    }
    const latest = state.latest;
    if (!latest) return lenses;
    const seen = new Set<string>();
    const text = document.getText();
    for (const d of predicateDefinitions(text)) {
      if (d.kind !== "rule" || seen.has(d.name) || d.name.startsWith("__")) continue;
      seen.add(d.name);
      const line = document.positionAt(d.start).line;
      const count = latest.counts[d.name] ?? 0;
      // A scratch is never saved: "since saved" means nothing there.
      const change = this.scratch.has(document.uri.toString()) ? "" : this.change(state, d.name);
      const stale = state.problem ? " (before the last edit)" : "";
      const expected = state.expected?.predicates[d.name];
      const check = expected ? verdict(expected, latest.rows[d.name] ?? []) : undefined;
      const pin = check ? (check.ok ? " · $(pass) as expected" : ` · $(error) ${check.label}`) : "";
      const at = new vscode.Range(line, 0, line, 0);
      lenses.push(
        new vscode.CodeLens(at, {
          title: `$(pulse) ${d.name} · ${plural(count, "row")}${change ? ` · ${change} since saved` : ""}${pin}${stale}`,
          command: "prometheux.live.show",
          arguments: [document.uri, d.name],
          tooltip: `${d.name}: ${plural(count, "row")} on vadalog-lite (${Math.round(latest.ms)} ms)${check ? `, ${check.label}` : ""}. Click for the rows.`,
        }),
      );
      if (this.scratch.has(document.uri.toString()) || state.problem) continue;
      if (!expected) {
        lenses.push(new vscode.CodeLens(at, {
          title: "$(pin) Expect these rows",
          command: "prometheux.expect.pin",
          arguments: [document.uri, d.name],
          tooltip: `Pin ${d.name}'s current rows in ${document.uri.path.split("/").pop()?.replace(/\.[^.]+$/, "")}.expected.json: from then on, any change to them is flagged here and in the Test panel.`,
        }));
      } else if (check && !check.ok) {
        lenses.push(new vscode.CodeLens(at, {
          title: "$(check) Accept these rows",
          command: "prometheux.expect.pin",
          arguments: [document.uri, d.name],
          tooltip: `Make the current rows of ${d.name} the expected ones.`,
        }));
      }
    }
    return lenses;
  }

  private change(state: FileState, name: string): string {
    const { latest, baseline } = state;
    if (!latest || !baseline || latest === baseline) return "";
    const exact = !latest.truncated.has(name) && !baseline.truncated.has(name);
    const diff = diffRows(baseline.rows[name] ?? [], latest.rows[name] ?? [], exact);
    return diffLabel(diff, baseline.counts[name] ?? 0, latest.counts[name] ?? 0);
  }

  /** A predicate's rows from the latest live run, with what changed since saved marked. */
  private table(state: FileState, name: string): ResultTable | undefined {
    const latest = state.latest;
    if (!latest || !(name in latest.counts)) return undefined;
    const rows = latest.rows[name] ?? [];
    // Rows that differ from the pinned ones come first, marked against them.
    const expected = state.expected?.predicates[name];
    const check = expected && verdict(expected, rows);
    if (check && !check.ok) {
      const unexpected = new Set(check.diff.added.map((r) => JSON.stringify(r)));
      const same = rows.filter((r) => !unexpected.has(JSON.stringify(r)));
      return {
        name,
        columns: latest.columns[name] ?? expected.columns,
        types: latest.types[name],
        rows: [...check.diff.added, ...check.diff.removed, ...same],
        marks: [...check.diff.added.map(() => "added" as const), ...check.diff.removed.map(() => "removed" as const), ...same.map(() => null)],
        note: `${check.label} (green: not expected, struck: expected but missing)`,
      };
    }
    const baseline = state.baseline;
    const exact = !!baseline && !latest.truncated.has(name) && !baseline.truncated.has(name);
    if (!baseline || baseline === latest) return { name, columns: latest.columns[name] ?? [], types: latest.types[name], rows };
    const diff = diffRows(baseline.rows[name] ?? [], rows, exact);
    const added = new Set(diff.added.map((r) => JSON.stringify(r)));
    const label = diffLabel(diff, baseline.counts[name] ?? 0, latest.counts[name] ?? 0);
    // What changed comes first: added rows, then removed ones, then the rest.
    const same = rows.filter((r) => !added.has(JSON.stringify(r)));
    return {
      name,
      columns: latest.columns[name] ?? baseline.columns[name] ?? [],
      types: latest.types[name],
      rows: exact ? [...diff.added, ...diff.removed, ...same] : rows,
      marks: exact
        ? [...diff.added.map(() => "added" as const), ...diff.removed.map(() => "removed" as const), ...same.map(() => null)]
        : undefined,
      note: label ? `${label} since saved${exact ? "" : " (counts only: rows were cut at the row cap)"}` : undefined,
    };
  }

  /** Show a predicate's live rows in Results (the lens's command). */
  async show(uri: vscode.Uri, name: string): Promise<void> {
    const state = this.states.get(uri.toString());
    const table = state && this.table(state, name);
    if (!state?.latest || !table) return;
    const subtitle = `live on vadalog-lite (local) · ${Math.round(state.latest.ms)} ms · ${plural(state.latest.counts[name] ?? 0, "row")}`;
    await this.runner.present(`${name} · ${vscode.workspace.asRelativePath(uri)}`, subtitle, [table], state.latest.context);
  }

  /** Pin a predicate's current rows as the expected ones (or accept new ones). */
  async pin(uri: vscode.Uri, name: string): Promise<void> {
    const state = this.states.get(uri.toString());
    const latest = state?.latest;
    if (!state || !latest || !(name in latest.counts)) {
      vscode.window.showInformationMessage(`No live rows for ${name} yet.`);
      return;
    }
    let rows = latest.rows[name] ?? [];
    if (latest.truncated.has(name)) {
      // The live run cut the rows: run once more for all of them.
      const count = latest.counts[name];
      if (count > MAX_PINNED_ROWS) {
        vscode.window.showWarningMessage(`${name} has ${count.toLocaleString()} rows: at most ${MAX_PINNED_ROWS.toLocaleString()} can be pinned.`);
        return;
      }
      const { bin, program, params } = latest.context;
      rows = ((await runLocal(bin, program, 0, undefined, params, true)).evaluation.resultSet as Record<string, unknown[][]>)[name] ?? [];
    }
    const file = writeExpectation(uri.fsPath, name, latest.columns[name] ?? [], rows);
    this.output.appendLine(`📌 Pinned ${plural(rows.length, "row")} of ${name} in ${vscode.workspace.asRelativePath(file)}`);
    this.pinned.fire(uri);
    const document = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString());
    if (document) this.schedule(document, 0);
  }

  resume(uri: vscode.Uri): void {
    const state = this.states.get(uri.toString());
    if (state) state.off = undefined;
    const document = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString());
    if (document) this.schedule(document, 0);
    this.lensesChanged.fire();
  }

  // ── Scratch ────────────────────────────────────────────────────────────────

  /** A scratch document next to a Vadalog file: its rules run against everything the file derives. */
  async openScratch(uri?: vscode.Uri): Promise<vscode.TextDocument | undefined> {
    const base = uri ?? vscode.window.activeTextEditor?.document.uri;
    if (!base || base.scheme !== "file") {
      vscode.window.showInformationMessage("Open a Vadalog file of the workspace, then open its scratch.");
      return undefined;
    }
    const name = vscode.workspace.asRelativePath(base);
    const document = await vscode.workspace.openTextDocument({
      language: "vadalog",
      content: `% Scratch for ${name}: rules here run against everything it derives, live.\n% Nothing here is saved into ${name}. Try: mine(X) <- some_predicate(X).\n\n`,
    });
    this.scratch.set(document.uri.toString(), base);
    const editor = await vscode.window.showTextDocument(document, { viewColumn: vscode.ViewColumn.Beside });
    const end = document.lineAt(document.lineCount - 1).range.end;
    editor.selection = new vscode.Selection(end, end);
    this.schedule(document, 0);
    return document;
  }

  /** The scratch's own predicates in Results, every time it runs. */
  private async presentScratch(document: vscode.TextDocument, snapshot: Snapshot): Promise<void> {
    const names = [...new Set(predicateDefinitions(document.getText()).filter((d) => d.kind === "rule").map((d) => d.name))];
    const tables = names
      .filter((n) => n in snapshot.counts)
      .map((n): ResultTable => ({ name: n, columns: snapshot.columns[n] ?? [], types: snapshot.types[n], rows: snapshot.rows[n] ?? [] }));
    if (!tables.length) return;
    const base = this.scratch.get(document.uri.toString());
    const title = `scratch · ${base ? vscode.workspace.asRelativePath(base) : ""}`;
    await this.runner.present(title, `live on vadalog-lite (local) · ${Math.round(snapshot.ms)} ms`, tables, snapshot.context);
  }

  dispose(): void {
    for (const key of [...this.pending.keys()]) this.cancel(key);
    for (const subscription of this.subscriptions) subscription.dispose();
  }
}
