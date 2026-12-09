// Hover a predicate anywhere (a rule head or body, an @output string): its
// live rows from vadalog-lite (count, what changed since saved, the first
// rows), and what defines it, with links to each definition.
import * as vscode from "vscode";
import type { LiveResults } from "../run/liveResults";
import { isDialectFunction } from "./completion";
import { type Definition, definitionsOf } from "./symbols";
import type { WorkspaceIndex } from "./workspaceIndex";

const LANGUAGE_ID = "vadalog";
const WORD = /[a-z][A-Za-z0-9_]*/;
const ROWS_SHOWN = 5;

const plural = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;

/** A cell for a markdown table: pipes and line breaks escaped, long values cut. */
function cell(value: unknown): string {
  const text = value === null || value === undefined ? "" : typeof value === "object" ? JSON.stringify(value) : String(value);
  const short = text.length > 40 ? `${text.slice(0, 39)}…` : text;
  return short.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\n/g, " ");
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
    if (!range) return undefined;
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
        md.appendMarkdown(`| ${live.columns.map(cell).join(" | ")} |\n|${live.columns.map(() => "---").join("|")}|\n`);
        for (const row of live.rows.slice(0, ROWS_SHOWN)) md.appendMarkdown(`| ${row.map(cell).join(" | ")} |\n`);
        md.appendMarkdown("\n");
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
