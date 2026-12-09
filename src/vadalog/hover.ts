// Hover a predicate anywhere (a rule head or body, an @output string): its
// live rows from vadalog-lite (count, what changed since saved, the first
// rows), and what defines it, with links to each definition.
import * as vscode from "vscode";
import type { LiveResults } from "../run/liveResults";
import { columnDecimals, displayNumber } from "../results/explore";
import { isDialectFunction } from "./completion";
import { type Definition, definitionsOf } from "./symbols";
import type { WorkspaceIndex } from "./workspaceIndex";

const LANGUAGE_ID = "vadalog";
const WORD = /[a-z][A-Za-z0-9_]*/;
const ROWS_SHOWN = 5;

const plural = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;

/** A cell as plain text: numbers without float noise, long values cut, on one line. */
function cell(value: unknown, type?: string): string {
  const text =
    value === null || value === undefined
      ? ""
      : typeof value === "number"
        ? displayNumber(value, type)
        : typeof value === "object"
          ? JSON.stringify(value)
          : String(value);
  const flat = text.replace(/\s+/g, " ");
  return flat.length > 28 ? `${flat.slice(0, 27)}…` : flat;
}

/**
 * Rows as an aligned monospace block (hovers render tables without borders or padding): padded
 * columns, a rule under the header, numbers right-aligned.
 */
export function rowsBlock(columns: string[], types: string[] | undefined, rows: unknown[][]): string {
  const numeric = columns.map((_, c) => rows.some((r) => typeof r[c] === "number"));
  const decimals = columns.map((_, c) => columnDecimals(rows.map((r) => r[c]), types?.[c]));
  const cells = rows.map((r) =>
    columns.map((_, c) => {
      const v = r[c];
      const d = decimals[c];
      return typeof v === "number" && d !== undefined ? v.toFixed(d) : cell(v, types?.[c]);
    }),
  );
  const widths = columns.map((h, c) => Math.max(h.length, ...cells.map((r) => r[c].length)));
  const pad = (text: string, c: number) => (numeric[c] ? text.padStart(widths[c]) : text.padEnd(widths[c]));
  const line = (parts: string[]) => parts.map(pad).join("  ").trimEnd();
  return [line(columns), widths.map((w) => "─".repeat(w)).join("  "), ...cells.map(line)].join("\n");
}

/**
 * Whether column `col` of `line` is code a predicate can be named in: not in a `%` comment, and
 * not in a string unless the line is an annotation (`@output("reach")`).
 */
export function inCode(line: string, col: number): boolean {
  let quote: string | undefined;
  for (let i = 0; i < col; i++) {
    const c = line[i];
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = undefined;
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "%") return false;
  }
  return !quote || line.trimStart().startsWith("@");
}

/** A command link for trusted markdown. */
function commandLink(label: string, command: string, args: unknown[]): string {
  return `[${label}](command:${command}?${encodeURIComponent(JSON.stringify(args))})`;
}

interface Located {
  uri: vscode.Uri;
  line: number;
  definition: Definition;
}

export class VadalogHoverProvider implements vscode.HoverProvider, vscode.Disposable {
  private readonly registration: vscode.Disposable;

  constructor(
    private readonly index: WorkspaceIndex,
    private readonly live: LiveResults,
  ) {
    this.registration = vscode.languages.registerHoverProvider(LANGUAGE_ID, this);
  }

  async provideHover(document: vscode.TextDocument, position: vscode.Position, token: vscode.CancellationToken): Promise<vscode.Hover | undefined> {
    const range = document.getWordRangeAtPosition(position, WORD);
    if (!range || !inCode(document.lineAt(position.line).text, range.start.character)) return undefined;
    const after = document.getText(new vscode.Range(range.end, range.end.translate(0, 1)));
    if (after === ":") return undefined; // math:abs — a namespace
    const name = document.getText(range);
    const before = document.getText(new vscode.Range(range.start.translate(0, range.start.character > 0 ? -1 : 0), range.start));
    if (before === "#") return undefined; // #TC — a graph function

    const definitions = await this.definitions(document, name, token);
    const live = this.live.predicate(document.uri, name);
    // A built-in function used as one, not a predicate: leave it to other hovers.
    if (!definitions.length && !live && isDialectFunction(name)) return undefined;

    const md = new vscode.MarkdownString(undefined, true);
    md.isTrusted = { enabledCommands: ["prometheux.live.show", "prometheux.whyEmpty"] };
    md.supportHtml = false;

    if (live) {
      const change = live.change ? ` · ${live.change} since saved` : "";
      md.appendMarkdown(`**${name}** · ${plural(live.count, "row")}${change} *(live)*\n\n`);
      if (live.rows.length && live.columns.length) {
        md.appendCodeblock(rowsBlock(live.columns, live.types, live.rows.slice(0, ROWS_SHOWN)), "text");
      }
      const links: string[] = [];
      if (live.count > ROWS_SHOWN) links.push(`… ${plural(live.count - ROWS_SHOWN, "more row")}`);
      if (document.uri.scheme === "file" || document.isUntitled) links.push(commandLink("Show all rows", "prometheux.live.show", [document.uri, name]));
      links.push(commandLink(live.count ? "Trace rows through rules" : "Why is this empty?", "prometheux.whyEmpty", [name]));
      md.appendMarkdown(`${links.join(" · ")}\n\n`);
    } else {
      md.appendMarkdown(`**${name}**`);
      const status = this.live.status(document.uri);
      md.appendMarkdown(status ? ` *(no rows here: ${status})*\n\n` : "\n\n");
    }
    md.appendMarkdown(this.definedBy(name, definitions, live?.count));
    return new vscode.Hover(md, range);
  }

  /** What defines `name`: this file first, then the workspace's other Vadalog files. */
  private async definitions(document: vscode.TextDocument, name: string, token: vscode.CancellationToken): Promise<Located[]> {
    const here = definitionsOf(document.getText(), name).map((definition) => ({
      uri: document.uri,
      line: document.positionAt(definition.start).line + 1,
      definition,
    }));
    if (here.length) return here;
    const out: Located[] = [];
    for (const file of await this.index.files(document.uri, token)) {
      for (const definition of file.definitions.filter((d) => d.name === name)) {
        out.push({ uri: file.uri, line: file.lines.positionAt(definition.start).line + 1, definition });
      }
    }
    return out;
  }

  private definedBy(name: string, defs: Located[], liveCount: number | undefined): string {
    if (!defs.length) return liveCount === undefined ? "*Defined nowhere: no rule, fact or input defines it, so it is always empty.*" : "";
    const where = (d: Located) => `[${vscode.workspace.asRelativePath(d.uri)}:${d.line}](${d.uri.with({ fragment: `L${d.line}` }).toString()})`;
    const parts: string[] = [];
    const rules = defs.filter((d) => d.definition.kind === "rule");
    const facts = defs.filter((d) => d.definition.kind === "fact");
    const binds = defs.filter((d) => d.definition.kind === "bind");
    if (rules.length) parts.push(`${plural(rules.length, "rule")}: ${rules.slice(0, 5).map(where).join(", ")}${rules.length > 5 ? ", …" : ""}`);
    if (facts.length) parts.push(`${plural(facts.length, "fact")} from ${where(facts[0])}`);
    if (binds.length) parts.push(`an input (\`@bind\`) at ${binds.map(where).join(", ")}`);
    return `Defined by ${parts.join("; ")}.`;
  }

  dispose(): void {
    this.registration.dispose();
  }
}
