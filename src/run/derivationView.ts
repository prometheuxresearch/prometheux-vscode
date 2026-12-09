// "Why is this row here?": the derivation tree of a row from a local run,
// next to the Results panel. Each step opens where it comes from: the rule's
// line in its own file, the fact, or the input file.
import * as fs from "node:fs";
import * as vscode from "vscode";
import { predicateDefinitions } from "../vadalog/symbols";
import { type ExplainNode, type SourceSpan, sourceOf } from "./localRun";

const ICONS: Record<ExplainNode["kind"], string> = {
  rule: "symbol-function",
  aggregate: "symbol-operator",
  graph: "type-hierarchy",
  fact: "symbol-constant",
  input: "database",
  cycle: "debug-step-back",
};

interface Node {
  explain: ExplainNode;
  depth: number;
}

interface Place {
  label: string;
  uri: vscode.Uri;
  line: number;
}

const squash = (text: string) => text.replace(/\s+/g, "");

export class DerivationView implements vscode.TreeDataProvider<Node>, vscode.Disposable {
  static readonly viewId = "prometheux.derivation";
  private root: Node | undefined;
  private sources: SourceSpan[] = [];
  private readonly changed = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly view: vscode.TreeView<Node>;

  constructor() {
    this.view = vscode.window.createTreeView(DerivationView.viewId, { treeDataProvider: this, showCollapseAll: true });
  }

  /** The tree currently shown (used by the integration tests). */
  get current(): ExplainNode | undefined {
    return this.root?.explain;
  }

  async show(tree: ExplainNode, sources: SourceSpan[]): Promise<void> {
    this.root = { explain: tree, depth: 0 };
    this.sources = sources;
    this.view.description = tree.fact;
    this.changed.fire(undefined);
    await vscode.commands.executeCommand(`${DerivationView.viewId}.focus`, { preserveFocus: true });
  }

  getChildren(node?: Node): Node[] {
    if (!node) return this.root ? [this.root] : [];
    return node.explain.children.map((explain) => ({ explain, depth: node.depth + 1 }));
  }

  getTreeItem(node: Node): vscode.TreeItem {
    const { explain } = node;
    const hasChildren = explain.children.length > 0;
    const item = new vscode.TreeItem(
      explain.fact,
      hasChildren ? (node.depth < 4 ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.Collapsed) : vscode.TreeItemCollapsibleState.None,
    );
    item.iconPath = new vscode.ThemeIcon(ICONS[explain.kind]);
    const place = this.place(explain);
    const where = place ? `${place.label}:${place.line}` : undefined;
    item.description = this.describe(explain, where);
    const tooltip = new vscode.MarkdownString();
    tooltip.appendMarkdown(`**${explain.fact}**\n\n${this.describe(explain, where)}`);
    if (explain.rule) tooltip.appendCodeblock(explain.rule.text, "vadalog");
    item.tooltip = tooltip;
    if (place) {
      const position = new vscode.Position(Math.max(place.line - 1, 0), 0);
      item.command = {
        command: "vscode.open",
        title: "Open",
        arguments: [place.uri, { selection: new vscode.Range(position, position), preview: true }],
      };
    }
    return item;
  }

  private describe(explain: ExplainNode, where: string | undefined): string {
    const at = where ? ` · ${where}` : "";
    switch (explain.kind) {
      case "rule":
        return `rule${at}${explain.truncated ? " · deeper steps not shown" : ""}`;
      case "aggregate": {
        const unlisted = explain.contributors_listed === false ? " (not listed: the rule joins or filters)" : "";
        return `aggregate of ${explain.contributions ?? "?"} contribution(s)${unlisted}${at}`;
      }
      case "cycle":
        return "already explained above";
      case "graph":
        return `graph function${at}`;
      case "input":
        return `row of ${where ?? explain.source ?? "an input"}`;
      default:
        return `fact${at}`;
    }
  }

  /** Where a step comes from: the rule's line, the fact's clause, or the input file. */
  private place(explain: ExplainNode): Place | undefined {
    if (explain.rule) {
      const at = sourceOf(this.sources, explain.rule.line);
      return at && { label: at.label, uri: vscode.Uri.file(at.path), line: at.line };
    }
    if (explain.kind === "input" && explain.source && fs.existsSync(explain.source)) {
      return { label: vscode.workspace.asRelativePath(explain.source), uri: vscode.Uri.file(explain.source), line: 1 };
    }
    if (explain.kind === "fact") return this.findFact(explain);
    return undefined;
  }

  /** The fact's own clause if its text matches, else the first fact of its predicate. */
  private findFact(explain: ExplainNode): Place | undefined {
    let fallback: Place | undefined;
    for (const span of this.sources) {
      let text: string;
      try {
        text = fs.readFileSync(span.path, "utf8");
      } catch {
        continue;
      }
      const facts = predicateDefinitions(text).filter((d) => d.kind === "fact" && d.name === explain.predicate);
      for (const d of facts) {
        const place = { label: span.label, uri: vscode.Uri.file(span.path), line: text.slice(0, d.start).split("\n").length };
        const clause = text.slice(d.start, d.clauseEnd);
        if (squash(clause).startsWith(squash(explain.fact))) return place;
        fallback ??= place;
      }
    }
    return fallback;
  }

  dispose(): void {
    this.view.dispose();
    this.changed.dispose();
  }
}
