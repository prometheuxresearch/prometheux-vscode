// Diagnostics while typing, from vadalog-lite (see localCheck.ts). Runs on
// every Vadalog document, local files and logic concepts alike, without an
// account; the platform validator (validation.ts) still runs on save.
import * as fs from "node:fs";
import * as path from "node:path";
import * as vscode from "vscode";
import { isDialectFunction } from "./completion";
import { checkProgram, type Finding, VliteUnavailable } from "./localCheck";
import type { WorkspaceIndex } from "./workspaceIndex";
import { assemble, type SourceFile } from "../run/localRun";

const LANGUAGE_ID = "vadalog";
const DELAY_MS = 250;

const SEVERITY: Record<Finding["severity"], vscode.DiagnosticSeverity> = {
  error: vscode.DiagnosticSeverity.Error,
  warning: vscode.DiagnosticSeverity.Warning,
  info: vscode.DiagnosticSeverity.Information,
};

function settings(): vscode.WorkspaceConfiguration {
  return vscode.workspace.getConfiguration("prometheux.localCheck");
}

/** The vlite to run: the setting, else the copy shipped in the extension, else `vlite` on PATH. */
export function vliteBinary(extensionPath: string): string {
  const configured = settings().get<string>("vlitePath", "").trim();
  if (configured) return configured;
  const bundled = path.join(extensionPath, "bin", process.platform === "win32" ? "vlite.exe" : "vlite");
  return fs.existsSync(bundled) ? bundled : "vlite";
}

/** The range of a finding: from its column to the end of the word there, or the whole line. */
function rangeOf(finding: Finding, document: vscode.TextDocument): vscode.Range {
  const line = Math.min(Math.max(finding.line - 1, 0), document.lineCount - 1);
  const text = document.lineAt(line).text;
  if (finding.col <= 0) return new vscode.Range(line, text.length - text.trimStart().length, line, text.length);
  const start = Math.min(finding.col - 1, text.length);
  const word = /^[A-Za-z0-9_:$#@.{}]+|^[^\s]{1,2}/.exec(text.slice(start))?.[0] ?? "";
  return new vscode.Range(line, start, line, start + Math.max(word.length, 1));
}

function diagnostic(finding: Finding, document: vscode.TextDocument): vscode.Diagnostic {
  let { message, severity } = finding;
  if (finding.unknownFunction) {
    const known = isDialectFunction(finding.unknownFunction);
    message = known
      ? `${finding.unknownFunction} runs on the Prometheux engine only; the local check skips the rest of the file`
      : `Unknown function ${finding.unknownFunction}`;
    severity = known ? "info" : "warning";
  }
  const d = new vscode.Diagnostic(rangeOf(finding, document), message, SEVERITY[severity]);
  d.source = "vadalog-lite";
  return d;
}

export class LocalVadalogCheck implements vscode.Disposable {
  private readonly diagnostics = vscode.languages.createDiagnosticCollection("vadalog-lite");
  private readonly pending = new Map<string, { timer: NodeJS.Timeout; abort: AbortController }>();
  private readonly subscriptions: vscode.Disposable[];
  /** Set once vlite turns out to be missing; cleared when the settings change. */
  private unavailable = false;

  constructor(
    private readonly extensionPath: string,
    private readonly output: vscode.OutputChannel,
    private readonly index: WorkspaceIndex,
  ) {
    this.subscriptions = [
      this.diagnostics,
      vscode.workspace.onDidOpenTextDocument((document) => this.schedule(document, 0)),
      vscode.workspace.onDidChangeTextDocument((event) => this.schedule(event.document, DELAY_MS)),
      vscode.workspace.onDidCloseTextDocument((document) => this.forget(document)),
      // Another file may now define (or no longer define) a predicate this one uses.
      index.onDidChange(() => this.checkOpenDocuments(DELAY_MS)),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (!event.affectsConfiguration("prometheux.localCheck")) return;
        this.unavailable = false;
        this.diagnostics.clear();
        this.checkOpenDocuments();
      }),
    ];
    this.checkOpenDocuments();
  }

  private enabled(): boolean {
    return settings().get<boolean>("enabled", true) && !this.unavailable;
  }

  private checkOpenDocuments(delay = 0): void {
    for (const document of vscode.workspace.textDocuments) this.schedule(document, delay);
  }

  private schedule(document: vscode.TextDocument, delay: number): void {
    if (document.languageId !== LANGUAGE_ID || !this.enabled()) return;
    const key = document.uri.toString();
    this.cancel(key);
    const abort = new AbortController();
    const timer = setTimeout(() => void this.check(document, abort.signal), delay);
    this.pending.set(key, { timer, abort });
  }

  private cancel(key: string): void {
    const previous = this.pending.get(key);
    if (!previous) return;
    clearTimeout(previous.timer);
    previous.abort.abort();
    this.pending.delete(key);
  }

  private forget(document: vscode.TextDocument): void {
    this.cancel(document.uri.toString());
    this.diagnostics.delete(document.uri);
  }

  private async check(document: vscode.TextDocument, signal: AbortSignal): Promise<void> {
    const version = document.version;
    try {
      const bin = vliteBinary(this.extensionPath);
      // Checked with the workspace files it uses, so what they define (a graph function's input,
      // a predicate's arity) is known; only this file's findings are kept.
      const withFiles = async () => {
        if (document.uri.scheme !== "file") return document.getText();
        const entry: SourceFile = { label: document.uri.fsPath, path: document.uri.fsPath, text: document.getText() };
        const definers = async (name: string): Promise<SourceFile[]> =>
          (await this.index.files(document.uri))
            .filter((f) => f.uri.scheme === "file" && f.definitions.some((d) => d.name === name))
            .map((f) => ({ label: f.uri.fsPath, path: f.uri.fsPath, text: f.text }));
        return (await assemble(bin, entry, definers, signal)).program;
      };
      let findings = await checkProgram(bin, document.getText(), signal, withFiles);
      // Checked one file at a time: a predicate another file defines is not empty.
      const empty = findings.flatMap((f) => (f.emptyPredicate ? [f.emptyPredicate] : []));
      if (empty.length) {
        const elsewhere = await this.index.definedElsewhere(empty, document.uri);
        findings = findings.filter((f) => !f.emptyPredicate || !elsewhere.has(f.emptyPredicate));
      }
      if (signal.aborted || document.isClosed || document.version !== version) return;
      this.diagnostics.set(document.uri, findings.map((f) => diagnostic(f, document)));
    } catch (error) {
      if (signal.aborted) return;
      if (error instanceof VliteUnavailable) {
        this.unavailable = true;
        this.diagnostics.clear();
        this.output.appendLine(
          `Local Vadalog check off: ${error.message}. Install vadalog-lite or set prometheux.localCheck.vlitePath.`,
        );
        return;
      }
      this.output.appendLine(`Local Vadalog check failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  dispose(): void {
    for (const key of [...this.pending.keys()]) this.cancel(key);
    for (const subscription of this.subscriptions) subscription.dispose();
  }
}
