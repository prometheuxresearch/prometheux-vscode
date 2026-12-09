// The "Why" view next to the Results panel. It shows either why a row of a
// local run is there (its derivation tree) or why a predicate has no rows
// (each rule's steps with how many rows match after each one). Every node
// that comes from a line of a file opens it there.
import * as fs from "node:fs";
import * as vscode from "vscode";
import { predicateDefinitions } from "../vadalog/symbols";
import { type ExplainNode, type SourceSpan, sourceOf } from "./localRun";
import { droppedLabel, type WhyEmpty, type WhyEmptyStep } from "./whyEmpty";

const EXPLAIN_ICONS: Record<ExplainNode["kind"], string> = {
  rule: "symbol-function",
  aggregate: "symbol-operator",
  graph: "type-hierarchy",
  fact: "symbol-constant",
  input: "database",
  cycle: "debug-step-back",
};

interface Place {
  label: string;
  uri: vscode.Uri;
  line: number;
}

/** One line of the view. */
interface Node {
  label: string;
  description?: string;
  tooltip?: vscode.MarkdownString;
  icon: vscode.ThemeIcon;
  place?: Place;
  /** Run on click instead of opening `place`. */
  command?: vscode.Command;
  children: Node[];
  depth: number;
}

const squash = (text: string) => text.replace(/\s+/g, "");
const plural = (n: number, word: string) => `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;

export class DerivationView implements vscode.TreeDataProvider<Node>, vscode.Disposable {
  static readonly viewId = "prometheux.derivation";
  private root: Node | undefined;
  private sources: SourceSpan[] = [];
  private shownExplain: ExplainNode | undefined;
  private shownWhyEmpty: WhyEmpty | undefined;
  private readonly changed = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly view: vscode.TreeView<Node>;

  constructor() {
    this.view = vscode.window.createTreeView(DerivationView.viewId, { treeDataProvider: this, showCollapseAll: true });
  }

  /** The derivation tree currently shown (used by the integration tests). */
  get current(): ExplainNode | undefined {
    return this.shownExplain;
  }

  /** The "why empty" analysis currently shown (used by the integration tests). */
  get currentWhyEmpty(): WhyEmpty | undefined {
    return this.shownWhyEmpty;
  }

  /** Why a row is there. */
  async show(tree: ExplainNode, sources: SourceSpan[]): Promise<void> {
    this.sources = sources;
    this.shownExplain = tree;
    this.shownWhyEmpty = undefined;
    await this.display(this.explainNode(tree, 0), `why ${tree.fact}`);
  }

  /** Why a predicate has no rows. */
  async showWhyEmpty(why: WhyEmpty, sources: SourceSpan[]): Promise<void> {
    this.sources = sources;
    this.shownWhyEmpty = why;
    this.shownExplain = undefined;
    await this.display(this.whyEmptyNode(why, 0), why.rows ? `rows of ${why.predicate}` : `why is ${why.predicate} empty`);
  }

  private async display(root: Node, description: string): Promise<void> {
    this.root = root;
    this.view.description = description;
    this.changed.fire(undefined);
    await vscode.commands.executeCommand(`${DerivationView.viewId}.focus`, { preserveFocus: true });
  }

  getChildren(node?: Node): Node[] {
    if (!node) return this.root ? [this.root] : [];
    return node.children;
  }

  getTreeItem(node: Node): vscode.TreeItem {
    const state = !node.children.length
      ? vscode.TreeItemCollapsibleState.None
      : node.depth < 6
        ? vscode.TreeItemCollapsibleState.Expanded
        : vscode.TreeItemCollapsibleState.Collapsed;
    const item = new vscode.TreeItem(node.label, state);
    item.iconPath = node.icon;
    item.description = node.description;
    item.tooltip = node.tooltip;
    if (node.command) item.command = node.command;
    else if (node.place) {
      const position = new vscode.Position(Math.max(node.place.line - 1, 0), 0);
      item.command = {
        command: "vscode.open",
        title: "Open",
        arguments: [node.place.uri, { selection: new vscode.Range(position, position), preview: true }],
      };
    }
    return item;
  }

  // ── Why is this row here? ──────────────────────────────────────────────────

  private explainNode(explain: ExplainNode, depth: number): Node {
    const place = this.explainPlace(explain);
    const where = place ? `${place.label}:${place.line}` : undefined;
    const description = this.describe(explain, where);
    const tooltip = new vscode.MarkdownString();
    tooltip.appendMarkdown(`**${explain.fact}**\n\n${description}`);
    if (explain.rule) tooltip.appendCodeblock(explain.rule.text, "vadalog");
    return {
      label: explain.fact,
      description,
      tooltip,
      icon: new vscode.ThemeIcon(EXPLAIN_ICONS[explain.kind]),
      place,
      depth,
      children: explain.children.map((c) => this.explainNode(c, depth + 1)),
    };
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
  private explainPlace(explain: ExplainNode): Place | undefined {
    if (explain.rule) return this.lineOf(explain.rule.line);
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
        if (squash(text.slice(d.start, d.clauseEnd)).startsWith(squash(explain.fact))) return place;
        fallback ??= place;
      }
    }
    return fallback;
  }

  private lineOf(line: number): Place | undefined {
    const at = sourceOf(this.sources, line);
    return at && { label: at.label, uri: vscode.Uri.file(at.path), line: at.line };
  }

  // ── Why is this empty? ─────────────────────────────────────────────────────

  private whyEmptyNode(why: WhyEmpty, depth: number): Node {
    const children: Node[] = [];
    const note = (label: string, icon = "info"): Node => ({ label, icon: new vscode.ThemeIcon(icon), children: [], depth: depth + 1 });
    if (why.undefined) children.push(note("Defined nowhere: no rule, fact or input defines it", "question"));
    else if (why.inputOnly && !why.rules.length) children.push(note("Only facts or an input define it, and they have no rows"));
    for (const rule of why.rules) {
      const place = this.lineOf(rule.line);
      const steps: Node[] = rule.steps.map((step, s) => {
        const counted = step.count !== undefined;
        const zero = step.count === 0;
        const firstZero = zero && rule.steps.findIndex((x) => x.count === 0) === s;
        // Rows lost (or gained, when a join fans out) at this step.
        const before = s > 0 ? rule.steps[s - 1].count : undefined;
        const change = counted && before !== undefined ? (step.count as number) - before : 0;
        const parts: string[] = [];
        if (counted) parts.push(`${plural(step.count as number, "row")}${s ? " so far" : ""}`);
        if (change < 0) parts.push(`−${(-change).toLocaleString()} here`);
        if (change > 0) parts.push(`+${change.toLocaleString()} here`);
        if (s > 0 && step.alone !== undefined) parts.push(`${step.alone.toLocaleString()} on its own`);
        if (firstZero) parts.push("← nothing matches from here");
        return {
          label: step.text,
          description: parts.join(" · ") || "not measured",
          icon: !counted
            ? new vscode.ThemeIcon("circle-outline")
            : zero
              ? new vscode.ThemeIcon("error", new vscode.ThemeColor(firstZero ? "errorForeground" : "disabledForeground"))
              : change < 0
                ? new vscode.ThemeIcon("arrow-small-down", new vscode.ThemeColor("list.warningForeground"))
                : new vscode.ThemeIcon("pass", new vscode.ThemeColor("testing.iconPassed")),
          place,
          depth: depth + 2,
          children: [...this.droppedNodes(step, depth + 3), ...(step.empty ? [this.whyEmptyNode(step.empty, depth + 3)] : [])],
        };
      });
      if (rule.note) steps.push(note(rule.note, "warning"));
      const tooltip = new vscode.MarkdownString();
      tooltip.appendCodeblock(rule.text, "vadalog");
      // What the rule contributes: the rows that match its whole body.
      const last = rule.steps.at(-1)?.count;
      const first = rule.steps[0]?.count;
      // The step that loses the most rows, for the rule's one-line summary.
      let worst: { text: string; lost: number } | undefined;
      rule.steps.forEach((step, i) => {
        const prev = i > 0 ? rule.steps[i - 1].count : undefined;
        const lost = prev !== undefined && step.count !== undefined ? prev - step.count : 0;
        if (lost > 0 && (!worst || lost > worst.lost)) worst = { text: step.text, lost };
      });
      const short = (text: string) => (text.length > 40 ? `${text.slice(0, 39)}…` : text);
      const losing = rule.steps.filter((st, i) => i > 0 && st.count !== undefined && rule.steps[i - 1].count !== undefined && st.count < (rule.steps[i - 1].count as number));
      const grows = rule.steps.some((st, i) => i > 0 && st.count !== undefined && st.count > (rule.steps[i - 1].count ?? Infinity));
      const by = worst ? (losing.length > 1 ? `most dropped by ${short(worst.text)} (${worst.lost.toLocaleString()})` : `${worst.lost.toLocaleString()} dropped by ${short(worst.text)}`) : "";
      let fires = "";
      if (last === 0) fires = ` · never fires${worst ? ` (${first !== undefined ? `all ${first.toLocaleString()} dropped` : "rows run out"}${losing.length > 1 ? ", most" : ""} by ${short(worst.text)})` : ""}`;
      else if (last !== undefined) {
        if (worst && first !== undefined && !grows) fires = ` · ${last.toLocaleString()} of ${first.toLocaleString()} kept · ${by}`;
        else fires = ` · → ${plural(last, "row")}${worst && first !== undefined ? ` (${first.toLocaleString()} → ${last.toLocaleString()}, ${by})` : ""}`;
      }
      children.push({
        label: rule.text.length > 90 ? `${rule.text.slice(0, 89)}…` : rule.text,
        description: `rule${place ? ` · ${place.label}:${place.line}` : ""}${fires}`,
        tooltip,
        icon: last === 0 ? new vscode.ThemeIcon("warning", new vscode.ThemeColor("list.warningForeground")) : new vscode.ThemeIcon("symbol-function"),
        place,
        depth: depth + 1,
        children: steps,
      });
    }
    const title = why.rows ? `${why.predicate} has ${plural(why.rows, "row")}` : `${why.predicate} has no rows`;
    return {
      label: title,
      description: why.rules.length ? (why.rows ? "how each rule's rows flow" : "where each rule's rows run out") : undefined,
      icon: new vscode.ThemeIcon(why.rows ? "check" : "circle-slash"),
      depth,
      children,
    };
  }

  /** The rows a step dropped, each with why; a negation's blocking fact explains itself on click. */
  private droppedNodes(step: WhyEmptyStep, depth: number): Node[] {
    if (!step.dropped) return [];
    const nodes: Node[] = step.dropped.rows.map((row) => {
      const tooltip = new vscode.MarkdownString();
      tooltip.appendMarkdown(`Dropped by \`${step.text}\`: ${row.reason}.`);
      if (row.blocking) tooltip.appendMarkdown("\n\nClick to see why it holds.");
      return {
        label: droppedLabel(row.values),
        description: `dropped: ${row.reason}`,
        tooltip,
        icon: new vscode.ThemeIcon(row.blocking ? "question" : "remove"),
        command: row.blocking ? { command: "prometheux.explainFact", title: "Why does it hold?", arguments: [row.blocking] } : undefined,
        depth,
        children: [],
      };
    });
    const more = step.dropped.count - step.dropped.rows.length;
    if (more > 0) nodes.push({ label: `… ${more.toLocaleString()} more`, icon: new vscode.ThemeIcon("ellipsis"), depth, children: [] });
    return nodes;
  }

  dispose(): void {
    this.view.dispose();
    this.changed.dispose();
  }
}
