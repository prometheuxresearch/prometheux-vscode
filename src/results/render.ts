// Renders result tables with DOM APIs (values are never parsed as HTML).
// Runs inside the Results panel webview.
import type { ResultTable, ResultsMessage } from "./model";

export const STYLES = `
.px-results { font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); color: var(--vscode-foreground); }
.px-header { display: flex; align-items: baseline; gap: 12px; margin: 4px 0 8px; }
.px-title { font-weight: 600; }
.px-subtitle, .px-note { color: var(--vscode-descriptionForeground); }
.px-table-name { font-weight: 600; margin: 12px 0 4px; }
.px-scroll { overflow: auto; max-height: 60vh; border: 1px solid var(--vscode-panel-border, transparent); }
.px-results table { border-collapse: collapse; font-family: var(--vscode-editor-font-family); font-size: var(--vscode-editor-font-size); }
.px-results th, .px-results td { padding: 2px 10px; text-align: left; white-space: pre; border-bottom: 1px solid var(--vscode-panel-border, rgba(128,128,128,.25)); }
.px-results th { position: sticky; top: 0; background: var(--vscode-editor-background); }
.px-results th small { display: block; font-weight: normal; color: var(--vscode-descriptionForeground); }
.px-error { white-space: pre-wrap; color: var(--vscode-errorForeground); font-family: var(--vscode-editor-font-family); }
.px-pager { display: flex; align-items: center; gap: 8px; margin-top: 8px; }
.px-pager button { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); border: none; padding: 2px 10px; cursor: pointer; }
.px-pager button:disabled { opacity: .5; cursor: default; }
.px-results td.px-why { padding: 0 2px 0 4px; }
.px-why button { background: none; border: none; color: var(--vscode-textLink-foreground); cursor: pointer; font-weight: 600; padding: 0 4px; visibility: hidden; }
.px-results tr:hover .px-why button, .px-why button:focus { visibility: visible; }
.px-why-empty { background: none; border: none; color: var(--vscode-textLink-foreground); cursor: pointer; padding: 0 0 0 8px; font: inherit; }
.px-why-empty:hover { text-decoration: underline; }
.px-toggle { background: none; border: 1px solid var(--vscode-button-secondaryBackground, rgba(128,128,128,.4)); color: var(--vscode-foreground); cursor: pointer; margin-left: 8px; padding: 0 6px; font: inherit; font-size: .9em; border-radius: 3px; }
.px-changes-only tr.px-same { display: none; }
.px-results tr.px-added td { background: var(--vscode-diffEditor-insertedTextBackground, rgba(155,185,85,.2)); }
.px-results tr.px-removed td { background: var(--vscode-diffEditor-removedTextBackground, rgba(255,0,0,.2)); text-decoration: line-through; opacity: .8; }
`;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** Tables showing changes only; kept across re-renders of the panel. */
const changesOnly = new Set<string>();

function formatCell(value: unknown): string {
  if (value === null || value === undefined) return "";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

export function renderTable(
  table: ResultTable,
  maxRows: number,
  onExplain?: (row: number) => void,
  onWhyEmpty?: () => void,
): HTMLElement {
  const wrapper = el("div");
  const shown = table.rows.slice(0, maxRows);
  // Removed rows (live results) are shown struck through but are not rows any more.
  const removed = table.marks?.filter((m) => m === "removed").length ?? 0;
  const total = table.rows.length - removed;
  const count =
    (table.rows.length > maxRows ? `${maxRows} of ${total} rows` : `${total} rows`) + (removed ? ` · ${removed} removed` : "");
  const name = el("div", "px-table-name", `${table.name} `);
  name.append(el("span", "px-note", `(${count})`));
  if (table.note) name.append(el("span", "px-note", ` · ${table.note}`));
  const hasChanges = table.marks?.some((m) => m) ?? false;
  if (hasChanges) {
    const toggle = el("button", "px-toggle");
    const apply = () => {
      const on = changesOnly.has(table.name);
      wrapper.classList.toggle("px-changes-only", on);
      toggle.textContent = on ? "Show all rows" : "Show changes only";
    };
    toggle.addEventListener("click", () => {
      if (changesOnly.has(table.name)) changesOnly.delete(table.name);
      else changesOnly.add(table.name);
      apply();
    });
    name.append(toggle);
    queueMicrotask(apply);
  }
  if (onWhyEmpty && table.rows.length === 0) {
    const why = el("button", "px-why-empty", "Why is this empty?");
    why.addEventListener("click", () => onWhyEmpty());
    name.append(why);
  }
  wrapper.append(name);

  const scroll = el("div", "px-scroll");
  const grid = el("table");
  const head = el("tr");
  if (onExplain) head.append(el("th"));
  table.columns.forEach((column, index) => {
    const th = el("th", undefined, column);
    const type = table.types?.[index];
    if (type) th.append(el("small", undefined, type));
    head.append(th);
  });
  const thead = el("thead");
  thead.append(head);
  grid.append(thead);
  const body = el("tbody");
  shown.forEach((row, index) => {
    const tr = el("tr");
    const mark = table.marks?.[index];
    if (mark) tr.className = `px-${mark}`;
    else if (hasChanges) tr.className = "px-same";
    if (onExplain && mark === "removed") tr.append(el("td"));
    else if (onExplain) {
      const why = el("td", "px-why");
      const button = el("button", undefined, "?");
      button.title = "Why is this row here?";
      button.addEventListener("click", () => onExplain(index));
      why.append(button);
      tr.append(why);
    }
    for (const cell of row) tr.append(el("td", undefined, formatCell(cell)));
    body.append(tr);
  });
  grid.append(body);
  scroll.append(grid);
  wrapper.append(scroll);
  return wrapper;
}

export function renderMessage(
  root: HTMLElement,
  message: ResultsMessage,
  options: {
    maxRows: number;
    onPage?: (page: number) => void;
    onExplain?: (table: string, row: number) => void;
    onWhyEmpty?: (table: string) => void;
  },
): void {
  root.replaceChildren();
  root.className = "px-results";
  const header = el("div", "px-header");
  header.append(el("span", "px-title", message.title));
  root.append(header);

  if (message.type === "loading") {
    header.append(el("span", "px-subtitle", "Running…"));
    return;
  }
  if (message.type === "error") {
    root.append(el("div", "px-error", message.message));
    return;
  }
  if (message.subtitle) header.append(el("span", "px-subtitle", message.subtitle));
  if (!message.tables.length) root.append(el("div", "px-note", "No output predicates returned rows."));
  const onExplain = message.explainable ? options.onExplain : undefined;
  const onWhyEmpty = message.explainable ? options.onWhyEmpty : undefined;
  for (const table of message.tables) {
    root.append(
      renderTable(
        table,
        options.maxRows,
        onExplain && ((row) => onExplain(table.name, row)),
        onWhyEmpty && (() => onWhyEmpty(table.name)),
      ),
    );
  }

  const paging = message.paging;
  if (paging && paging.pageCount > 1 && options.onPage) {
    const onPage = options.onPage;
    const pager = el("div", "px-pager");
    const prev = el("button", undefined, "‹ Previous");
    const next = el("button", undefined, "Next ›");
    prev.disabled = paging.page <= 1;
    next.disabled = paging.page >= paging.pageCount;
    prev.addEventListener("click", () => onPage(paging.page - 1));
    next.addEventListener("click", () => onPage(paging.page + 1));
    pager.append(prev, el("span", "px-note", `Page ${paging.page} of ${paging.pageCount} · ${paging.total.toLocaleString()} rows`), next);
    root.append(pager);
  }
}
