// Renders result tables with DOM APIs (values are never parsed as HTML).
// Runs inside the Results panel webview.
import { bars, chartColumns, columnDecimals, columnStats, displayNumber, filterRows, graphData, isGraph, layout, sortRows, ticks } from "./explore";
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
.px-results td.px-num { text-align: right; font-variant-numeric: tabular-nums; }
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
.px-table-wrap { position: relative; }
.px-toolbar { display: flex; align-items: center; gap: 8px; margin: 2px 0 6px; flex-wrap: wrap; }
.px-search { background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-input-border, transparent); padding: 2px 6px; min-width: 180px; font: inherit; }
.px-modes { display: inline-flex; border: 1px solid var(--vscode-button-secondaryBackground, rgba(128,128,128,.4)); border-radius: 3px; overflow: hidden; }
.px-mode { background: none; border: none; color: var(--vscode-foreground); padding: 1px 10px; cursor: pointer; font: inherit; }
.px-mode.px-active { background: var(--vscode-button-background, #0078d4); color: var(--vscode-button-foreground, #fff); }
.px-select { background: var(--vscode-dropdown-background); color: var(--vscode-dropdown-foreground); border: 1px solid var(--vscode-dropdown-border, transparent); margin-bottom: 4px; font: inherit; }
.px-results th.px-sortable { cursor: pointer; user-select: none; }
.px-sort { color: var(--vscode-descriptionForeground); }
.px-tip { position: absolute; z-index: 2; pointer-events: none; background: var(--vscode-editorHoverWidget-background); border: 1px solid var(--vscode-editorHoverWidget-border); padding: 4px 8px; border-radius: 3px; max-width: 260px; }
.px-chart, .px-graph { max-width: 760px; display: block; font-family: var(--vscode-font-family); font-size: 11px; }
.px-grid { stroke: var(--vscode-editorWidget-border, rgba(128,128,128,.3)); stroke-width: 1; opacity: .5; }
.px-axis { fill: var(--vscode-descriptionForeground); }
.px-value { fill: var(--vscode-foreground); }
.px-bar-mark { fill: var(--vscode-charts-blue, #3794ff); }
.px-bar:hover .px-bar-mark, .px-bar:focus .px-bar-mark { opacity: .8; }
.px-bar:focus { outline: none; }
.px-edge { stroke: var(--vscode-charts-blue, #3794ff); stroke-opacity: .45; stroke-width: 1.5; }
.px-arrow { fill: var(--vscode-charts-blue, #3794ff); fill-opacity: .6; }
.px-node-mark { fill: var(--vscode-charts-blue, #3794ff); stroke: var(--vscode-editor-background); stroke-width: 2; }
.px-node { cursor: pointer; }
.px-node:hover .px-node-mark, .px-focus .px-node-mark { stroke: var(--vscode-focusBorder); }
.px-faded { opacity: .15; }
.px-graph .px-axis { paint-order: stroke; stroke: var(--vscode-editor-background, #1f1f1f); stroke-width: 3px; stroke-linejoin: round; }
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

function formatCell(value: unknown, type?: string): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return displayNumber(value, type);
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

/** How a table is being looked at; kept across re-renders of the panel. */
interface TableView {
  mode: "table" | "chart" | "graph";
  filter: string;
  sortCol?: number;
  descending?: boolean;
  valueCol?: number;
  /** Graph: the node whose edges are highlighted. */
  focus?: string;
}
const views = new Map<string, TableView>();

const SVG = "http://www.w3.org/2000/svg";
function svg<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}, text?: string): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = text;
  return node;
}

/** A tooltip owned by `host`; values lead, labels follow. */
function tooltip(host: HTMLElement) {
  const tip = el("div", "px-tip");
  tip.hidden = true;
  host.append(tip);
  return {
    show(event: PointerEvent | FocusEvent, value: string, label: string) {
      tip.replaceChildren(el("strong", undefined, value), el("div", "px-note", label));
      tip.hidden = false;
      const box = host.getBoundingClientRect();
      const at = "clientX" in event ? { x: event.clientX, y: event.clientY } : (() => {
        const r = (event.target as Element).getBoundingClientRect();
        return { x: r.right, y: r.top };
      })();
      tip.style.left = `${Math.min(at.x - box.left + 12, box.width - 180)}px`;
      tip.style.top = `${at.y - box.top + 12}px`;
    },
    hide() {
      tip.hidden = true;
    },
  };
}

const fmt = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 2 });

function renderChart(table: ResultTable, view: TableView, indices: number[], host: HTMLElement): void {
  const columns = chartColumns(table);
  if (!columns) return;
  const valueCol = columns.values.includes(view.valueCol ?? -1) ? (view.valueCol as number) : columns.values[0];
  if (columns.values.length > 1) {
    const pick = el("select", "px-select");
    pick.title = "The column the bars measure";
    for (const c of columns.values) {
      const option = el("option", undefined, table.columns[c]);
      option.value = String(c);
      option.selected = c === valueCol;
      pick.append(option);
    }
    pick.addEventListener("change", () => {
      view.valueCol = Number(pick.value);
      host.dispatchEvent(new Event("px-rerender"));
    });
    host.append(pick);
  }
  const { bars: data, hidden } = bars(table, valueCol, indices, 30);
  if (!data.length) {
    host.append(el("div", "px-note", "No numeric values to chart."));
    return;
  }
  const values = data.map((b) => b.value);
  const axis = ticks(Math.max(...values), Math.min(...values));
  const lo = axis[0];
  const hi = axis[axis.length - 1];
  const width = 640;
  const labelW = 190;
  const valueW = 80;
  const barH = 18;
  const rowH = 26;
  const top = 6;
  const plotW = width - labelW - valueW;
  const height = top + data.length * rowH + 24;
  const x = (v: number) => labelW + ((v - lo) / (hi - lo || 1)) * plotW;
  const chart = svg("svg", { viewBox: `0 0 ${width} ${height}`, width: "100%", class: "px-chart", role: "img" });
  chart.append(svg("title", {}, `${table.name}: ${table.columns[valueCol]} per row, largest first`));
  for (const t of axis) {
    chart.append(svg("line", { x1: x(t), x2: x(t), y1: top, y2: height - 20, class: "px-grid" }));
    chart.append(svg("text", { x: x(t), y: height - 6, class: "px-axis", "text-anchor": "middle" }, fmt(t)));
  }
  const tip = tooltip(host);
  data.forEach((b, i) => {
    const y = top + i * rowH + (rowH - barH) / 2;
    const x0 = x(Math.max(0, lo));
    const x1 = x(b.value);
    const left = Math.min(x0, x1);
    const w = Math.max(Math.abs(x1 - x0), 1);
    const r = Math.min(4, w);
    // Rounded at the data end, square at the baseline.
    const d = b.value >= 0
      ? `M${left},${y} h${w - r} a${r},${r} 0 0 1 ${r},${r} v${barH - 2 * r} a${r},${r} 0 0 1 -${r},${r} h-${w - r} z`
      : `M${left + w},${y} h-${w - r} a${r},${r} 0 0 0 -${r},${r} v${barH - 2 * r} a${r},${r} 0 0 0 ${r},${r} h${w - r} z`;
    const group = svg("g", { class: "px-bar", tabindex: 0 });
    group.append(svg("rect", { x: 0, y: top + i * rowH, width, height: rowH, fill: "transparent" }));
    group.append(svg("path", { d, class: "px-bar-mark" }));
    const label = b.label.length > 28 ? `${b.label.slice(0, 27)}…` : b.label;
    group.append(svg("text", { x: labelW - 8, y: y + barH - 5, class: "px-axis", "text-anchor": "end" }, label));
    group.append(svg("text", { x: Math.max(x0, x1) + 6, y: y + barH - 5, class: "px-value" }, fmt(b.value)));
    const show = (e: PointerEvent | FocusEvent) => tip.show(e, fmt(b.value), `${table.columns[valueCol]} · ${b.label}`);
    group.addEventListener("pointermove", show);
    group.addEventListener("focus", show);
    group.addEventListener("pointerleave", () => tip.hide());
    group.addEventListener("blur", () => tip.hide());
    chart.append(group);
  });
  host.append(chart);
  if (hidden) host.append(el("div", "px-note", `The ${data.length} largest; ${hidden.toLocaleString()} more in the table.`));
}

const MAX_EDGES = 400;

function renderGraph(table: ResultTable, view: TableView, indices: number[], host: HTMLElement): void {
  const graph = graphData(table, indices);
  if (graph.edges.length > MAX_EDGES) {
    host.append(el("div", "px-note", `${graph.edges.length.toLocaleString()} edges are too many to draw: filter the table first (at most ${MAX_EDGES}).`));
    return;
  }
  const width = 720;
  const height = 440;
  const pos = layout(graph, width, height);
  const focus = view.focus !== undefined ? graph.nodes.indexOf(view.focus) : -1;
  const touches = (e: (typeof graph.edges)[number]) => focus < 0 || e.source === focus || e.target === focus;
  const near = new Set<number>(focus < 0 ? [] : [focus, ...graph.edges.filter(touches).flatMap((e) => [e.source, e.target])]);
  const chart = svg("svg", { viewBox: `0 0 ${width} ${height}`, width: "100%", class: "px-graph", role: "img" });
  chart.append(svg("title", {}, `${table.name}: ${graph.nodes.length} nodes, ${graph.edges.length} edges`));
  // Wide invisible strokes make the thin edges easy to hover.
  chart.append(svg("style", {}, ".px-edge { pointer-events: stroke; }"));
  const defs = svg("defs");
  const marker = svg("marker", { id: "px-arrow", viewBox: "0 0 10 10", refX: 16, refY: 5, markerWidth: 6, markerHeight: 6, orient: "auto-start-reverse" });
  marker.append(svg("path", { d: "M0,0 L10,5 L0,10 z", class: "px-arrow" }));
  defs.append(marker);
  chart.append(defs);
  const tip = tooltip(host);
  for (const e of graph.edges) {
    const a = pos[e.source];
    const b = pos[e.target];
    const line = svg("line", { x1: a.x, y1: a.y, x2: b.x, y2: b.y, class: `px-edge${touches(e) ? "" : " px-faded"}` });
    if (!e.twoWay) line.setAttribute("marker-end", "url(#px-arrow)");
    const arrow = e.twoWay ? "↔" : "→";
    line.addEventListener("pointermove", (ev) =>
      tip.show(ev, e.label || `${graph.nodes[e.source]} ${arrow} ${graph.nodes[e.target]}`, `${graph.nodes[e.source]} ${arrow} ${graph.nodes[e.target]}`),
    );
    line.addEventListener("pointerleave", () => tip.hide());
    chart.append(line);
  }
  graph.nodes.forEach((name, i) => {
    const p = pos[i];
    const faded = focus >= 0 && !near.has(i);
    const group = svg("g", { class: `px-node${faded ? " px-faded" : ""}${i === focus ? " px-focus" : ""}`, tabindex: 0 });
    group.append(svg("circle", { cx: p.x, cy: p.y, r: 12, fill: "transparent" }));
    group.append(svg("circle", { cx: p.x, cy: p.y, r: 6, class: "px-node-mark" }));
    group.append(svg("text", { x: p.x + 9, y: p.y + 4, class: "px-axis" }, name.length > 20 ? `${name.slice(0, 19)}…` : name));
    const degree = graph.edges.filter((e) => e.source === i || e.target === i).length;
    const show = (ev: PointerEvent | FocusEvent) => tip.show(ev, name, `${degree} edge${degree === 1 ? "" : "s"} · click to ${i === focus ? "show all" : "focus"}`);
    group.addEventListener("pointermove", show);
    group.addEventListener("focus", show);
    group.addEventListener("pointerleave", () => tip.hide());
    group.addEventListener("click", () => {
      view.focus = view.focus === name ? undefined : name;
      host.dispatchEvent(new Event("px-rerender"));
    });
    chart.append(group);
  });
  host.append(chart);
  host.append(el("div", "px-note", focus >= 0 ? `Focused on ${view.focus}: click it again to show all.` : "Click a node to focus on its edges."));
}

export function renderTable(
  table: ResultTable,
  maxRows: number,
  onExplain?: (row: number) => void,
  onWhyEmpty?: () => void,
): HTMLElement {
  const wrapper = el("div", "px-table-wrap");
  const view = views.get(table.name) ?? { mode: "table", filter: "" };
  views.set(table.name, view);
  const canChart = !!chartColumns(table);
  const canGraph = isGraph(table);
  if ((view.mode === "chart" && !canChart) || (view.mode === "graph" && !canGraph)) view.mode = "table";

  // Removed rows (live results) are shown struck through but are not rows any more.
  const removed = table.marks?.filter((m) => m === "removed").length ?? 0;
  const total = table.rows.length - removed;
  const hasChanges = table.marks?.some((m) => m) ?? false;

  const name = el("div", "px-table-name", `${table.name} `);
  const countNote = el("span", "px-note");
  name.append(countNote);
  if (table.note) name.append(el("span", "px-note", ` · ${table.note}`));
  if (onWhyEmpty && table.rows.length === 0) {
    const why = el("button", "px-why-empty", "Why is this empty?");
    why.addEventListener("click", () => onWhyEmpty());
    name.append(why);
  }
  wrapper.append(name);

  const body = el("div", "px-table-body");
  const toolbar = el("div", "px-toolbar");
  if (table.rows.length) {
    const search = el("input", "px-search");
    search.type = "search";
    search.placeholder = "Filter rows…";
    search.value = view.filter;
    search.addEventListener("input", () => {
      view.filter = search.value;
      draw();
    });
    toolbar.append(search);
    if (canChart || canGraph) {
      const modes = el("span", "px-modes");
      for (const [mode, label] of [["table", "Table"], ["chart", "Chart"], ["graph", "Graph"]] as const) {
        if ((mode === "chart" && !canChart) || (mode === "graph" && !canGraph)) continue;
        const button = el("button", `px-mode${view.mode === mode ? " px-active" : ""}`, label);
        button.addEventListener("click", () => {
          view.mode = mode;
          modes.querySelectorAll("button").forEach((b) => b.classList.toggle("px-active", b === button));
          draw();
        });
        modes.append(button);
      }
      toolbar.append(modes);
    }
    if (hasChanges) {
      const toggle = el("button", "px-toggle");
      toggle.addEventListener("click", () => {
        if (changesOnly.has(table.name)) changesOnly.delete(table.name);
        else changesOnly.add(table.name);
        draw();
      });
      toolbar.append(toggle);
      toggle.dataset.role = "changes";
    }
    wrapper.append(toolbar);
  }
  wrapper.append(body);
  body.addEventListener("px-rerender", () => draw());

  function draw(): void {
    body.replaceChildren();
    const onlyChanges = changesOnly.has(table.name);
    const toggle = toolbar.querySelector<HTMLButtonElement>('[data-role="changes"]');
    if (toggle) toggle.textContent = onlyChanges ? "Show all rows" : "Show changes only";
    let indices = filterRows(table.rows, view.filter);
    if (onlyChanges) indices = indices.filter((i) => table.marks?.[i]);
    const shownCount = indices.filter((i) => table.marks?.[i] !== "removed").length;
    const filtered = view.filter.trim() || onlyChanges;
    countNote.textContent = `(${filtered ? `${shownCount} of ` : ""}${total} rows${removed ? ` · ${removed} removed` : ""})`;
    if (view.mode === "chart") return renderChart(table, view, indices.filter((i) => table.marks?.[i] !== "removed"), body);
    if (view.mode === "graph") return renderGraph(table, view, indices.filter((i) => table.marks?.[i] !== "removed"), body);
    if (view.sortCol !== undefined) indices = sortRows(table.rows, indices, view.sortCol, !!view.descending);

    const scroll = el("div", "px-scroll");
    const grid = el("table");
    const head = el("tr");
    if (onExplain) head.append(el("th"));
    table.columns.forEach((column, index) => {
      const th = el("th", "px-sortable", column);
      const type = table.types?.[index];
      if (type) th.append(el("small", undefined, type));
      if (view.sortCol === index) th.append(el("span", "px-sort", view.descending ? " ▼" : " ▲"));
      const stats = columnStats(table, index);
      th.title = [
        `${stats.distinct.toLocaleString()} distinct`,
        stats.empty ? `${stats.empty.toLocaleString()} empty` : "",
        stats.min !== undefined ? `min ${fmt(stats.min)} · max ${fmt(stats.max as number)}` : "",
        "Click to sort",
      ].filter(Boolean).join("\n");
      th.addEventListener("click", () => {
        // Ascending, descending, then back to the original order.
        if (view.sortCol !== index) Object.assign(view, { sortCol: index, descending: false });
        else if (!view.descending) view.descending = true;
        else Object.assign(view, { sortCol: undefined, descending: false });
        draw();
      });
      head.append(th);
    });
    const thead = el("thead");
    thead.append(head);
    grid.append(thead);
    const tbody = el("tbody");
    // Decimals per column, so the points line up; the exact value is in the cell's tooltip.
    const decimals = table.columns.map((_, c) => columnDecimals(table.rows.map((r) => r[c]), table.types?.[c]));
    for (const i of indices.slice(0, maxRows)) {
      const tr = el("tr");
      const mark = table.marks?.[i];
      if (mark) tr.className = `px-${mark}`;
      if (onExplain && mark === "removed") tr.append(el("td"));
      else if (onExplain) {
        const why = el("td", "px-why");
        const button = el("button", undefined, "?");
        button.title = "Why is this row here?";
        button.addEventListener("click", () => onExplain(i));
        why.append(button);
        tr.append(why);
      }
      table.rows[i].forEach((cell, c) => {
        const d = decimals[c];
        const exact = formatCell(cell, table.types?.[c]);
        const shown = typeof cell === "number" && d !== undefined ? cell.toFixed(d) : exact;
        const td = el("td", typeof cell === "number" ? "px-num" : undefined, shown);
        if (shown !== exact) td.title = exact;
        tr.append(td);
      });
      tbody.append(tr);
    }
    grid.append(tbody);
    scroll.append(grid);
    body.append(scroll);
    if (indices.length > maxRows) body.append(el("div", "px-note", `Showing ${maxRows.toLocaleString()} of ${indices.length.toLocaleString()} rows.`));
  }
  draw();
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
