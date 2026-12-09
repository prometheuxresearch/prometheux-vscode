// Exploring a result table in the Results panel: sorting, filtering, column
// stats, the bar chart's data and the graph view's layout. Bundled into the
// webview: no `vscode` or Node imports, and no DOM either (unit-tested).
import type { ResultTable } from "./model";

const NUMERIC = new Set(["INT", "DOUBLE", "LONG", "FLOAT"]);

export function isNumericColumn(table: ResultTable, col: number): boolean {
  const type = table.types?.[col]?.toUpperCase();
  if (type) return NUMERIC.has(type);
  return table.rows.some((r) => typeof r[col] === "number") && table.rows.every((r) => r[col] === null || typeof r[col] === "number");
}

export function cellText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return displayNumber(value);
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

/**
 * Decimals to show for a column of decimals, the same on every row so the points line up: compact
 * (2 above 1, 3 significant below), at most 4. Undefined for a column without decimals.
 */
export function columnDecimals(values: unknown[], type?: string): number | undefined {
  const isDouble = type?.toUpperCase() === "DOUBLE";
  const doubles = values.filter((v): v is number => typeof v === "number" && (!Number.isInteger(v) || isDouble));
  if (!doubles.length) return undefined;
  const needed = doubles.map((v) => {
    const compact = Math.abs(v) >= 1 || v === 0 ? Number(v.toFixed(2)) : Number(v.toPrecision(3));
    return (String(compact).split(".")[1] ?? "").length;
  });
  return Math.min(4, Math.max(1, ...needed));
}

/** A number for reading: float noise rounded away (13.600000000000001 → 13.6); a DOUBLE keeps its ".0". */
export function displayNumber(value: number, type?: string): string {
  if (!Number.isFinite(value)) return String(value);
  if (Number.isInteger(value)) return type?.toUpperCase() === "DOUBLE" ? `${value}.0` : String(value);
  return String(Number(value.toPrecision(12)));
}

export interface ColumnStats {
  distinct: number;
  empty: number;
  min?: number;
  max?: number;
}

export function columnStats(table: ResultTable, col: number): ColumnStats {
  const values = table.rows.map((r) => r[col]);
  const present = values.filter((v) => v !== null && v !== undefined);
  const stats: ColumnStats = { distinct: new Set(present.map(cellText)).size, empty: values.length - present.length };
  const numbers = present.filter((v): v is number => typeof v === "number");
  if (numbers.length) {
    stats.min = Math.min(...numbers);
    stats.max = Math.max(...numbers);
  }
  return stats;
}

const isEmpty = (v: unknown) => v === null || v === undefined;

function compare(a: unknown, b: unknown): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  return cellText(a).localeCompare(cellText(b), undefined, { numeric: true });
}

/** Row indices (into `rows`) that match `query` in any cell, case-insensitive; all when empty. */
export function filterRows(rows: unknown[][], query: string, candidates?: number[]): number[] {
  const all = candidates ?? rows.map((_, i) => i);
  const q = query.trim().toLowerCase();
  if (!q) return all;
  return all.filter((i) => rows[i].some((cell) => cellText(cell).toLowerCase().includes(q)));
}

/** `indices` sorted by column `col`, ascending or descending; ties keep their order. */
export function sortRows(rows: unknown[][], indices: number[], col: number, descending: boolean): number[] {
  return indices
    .map((i, pos) => ({ i, pos }))
    .sort((x, y) => {
      const a = rows[x.i][col];
      const b = rows[y.i][col];
      // Empty cells go last whichever the direction.
      if (isEmpty(a) || isEmpty(b)) return isEmpty(a) === isEmpty(b) ? x.pos - y.pos : isEmpty(a) ? 1 : -1;
      const c = compare(a, b);
      return (descending ? -c : c) || x.pos - y.pos;
    })
    .map((x) => x.i);
}

// ── Chart ────────────────────────────────────────────────────────────────────

/** A bar chart needs a numeric column and something else to label the bars with. */
export function chartColumns(table: ResultTable): { values: number[]; labels: number[] } | undefined {
  const values = table.columns.map((_, i) => i).filter((i) => isNumericColumn(table, i));
  const labels = table.columns.map((_, i) => i).filter((i) => !values.includes(i));
  if (!values.length || !table.rows.length) return undefined;
  // All numeric: label with every column but the value.
  return { values, labels };
}

export interface Bar {
  label: string;
  value: number;
  /** The row the bar comes from (index into the table's rows). */
  row: number;
}

/** One bar per row, largest first, at most `limit`. */
export function bars(table: ResultTable, valueCol: number, rows: number[], limit = 30): { bars: Bar[]; hidden: number } {
  const labels = table.columns.map((_, i) => i).filter((i) => i !== valueCol);
  const all = rows
    .filter((i) => typeof table.rows[i][valueCol] === "number")
    .map((i) => ({
      label: labels.length ? labels.map((c) => cellText(table.rows[i][c])).join(" · ") : `#${i + 1}`,
      value: table.rows[i][valueCol] as number,
      row: i,
    }))
    .sort((a, b) => b.value - a.value);
  return { bars: all.slice(0, limit), hidden: Math.max(0, all.length - limit) };
}

/** Round, readable axis ticks from 0 (or the minimum, when negative) to the maximum. */
export function ticks(max: number, min = 0, count = 4): number[] {
  const span = max - Math.min(0, min);
  if (span <= 0) return [0];
  const raw = span / count;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  // Up to the first tick at or past the maximum, so the longest bar stays inside the axis.
  for (let v = Math.floor(Math.min(0, min) / step) * step; ; v += step) {
    out.push(Number(v.toPrecision(12)));
    if (v >= max) break;
  }
  return out;
}

// ── Graph ────────────────────────────────────────────────────────────────────

/** A relation draws as a graph when its first two columns are node ids (not decimals). */
export function isGraph(table: ResultTable): boolean {
  if (table.columns.length < 2 || !table.rows.length) return false;
  const type = (c: number) => table.types?.[c]?.toUpperCase();
  return type(0) !== "DOUBLE" && type(1) !== "DOUBLE";
}

export interface GraphData {
  nodes: string[];
  /** `twoWay`: the reverse edge with the same label exists too; it is drawn once, without arrows. */
  edges: { source: number; target: number; label: string; row: number; twoWay: boolean }[];
}

/** Nodes are the values of the first two columns; each row is an edge, labelled with the rest. */
export function graphData(table: ResultTable, rows: number[]): GraphData {
  const ids = new Map<string, number>();
  const node = (v: unknown) => {
    const key = cellText(v);
    if (!ids.has(key)) ids.set(key, ids.size);
    return ids.get(key) as number;
  };
  const all = rows.map((i) => {
    const r = table.rows[i];
    return { source: node(r[0]), target: node(r[1]), label: r.slice(2).map(cellText).join(", "), row: i, twoWay: false };
  });
  // A pair of opposite edges with the same label is one two-way edge.
  const key = (s: number, t: number, label: string) => `${s}\u0000${t}\u0000${label}`;
  const present = new Set(all.map((e) => key(e.source, e.target, e.label)));
  const edges = all.filter((e) => {
    if (e.source === e.target || !present.has(key(e.target, e.source, e.label))) return true;
    e.twoWay = true;
    return e.source < e.target; // keep one of the two
  });
  return { nodes: [...ids.keys()], edges };
}

/**
 * A deterministic force-directed layout (Fruchterman-Reingold) in a `width` × `height` box:
 * nodes start on a circle, repel each other and are pulled together along edges.
 */
export function layout(graph: GraphData, width: number, height: number, iterations = 250): { x: number; y: number }[] {
  const n = graph.nodes.length;
  const cx = width / 2;
  const cy = height / 2;
  const pos = graph.nodes.map((_, i) => ({
    x: cx + (Math.min(width, height) / 3) * Math.cos((2 * Math.PI * i) / Math.max(n, 1)),
    y: cy + (Math.min(width, height) / 3) * Math.sin((2 * Math.PI * i) / Math.max(n, 1)),
  }));
  if (n < 2) return pos;
  const k = Math.sqrt((width * height) / n) * 0.75;
  let temperature = width / 8;
  for (let it = 0; it < iterations; it++) {
    const disp = pos.map(() => ({ x: 0, y: 0 }));
    for (let a = 0; a < n; a++) {
      for (let b = a + 1; b < n; b++) {
        const dx = pos[a].x - pos[b].x || 0.01;
        const dy = pos[a].y - pos[b].y || 0.01;
        const d = Math.max(Math.hypot(dx, dy), 0.01);
        const f = (k * k) / d;
        disp[a].x += (dx / d) * f;
        disp[a].y += (dy / d) * f;
        disp[b].x -= (dx / d) * f;
        disp[b].y -= (dy / d) * f;
      }
    }
    for (const e of graph.edges) {
      if (e.source === e.target) continue;
      const dx = pos[e.source].x - pos[e.target].x;
      const dy = pos[e.source].y - pos[e.target].y;
      const d = Math.max(Math.hypot(dx, dy), 0.01);
      const f = (d * d) / k;
      disp[e.source].x -= (dx / d) * f;
      disp[e.source].y -= (dy / d) * f;
      disp[e.target].x += (dx / d) * f;
      disp[e.target].y += (dy / d) * f;
    }
    for (let i = 0; i < n; i++) {
      const d = Math.max(Math.hypot(disp[i].x, disp[i].y), 0.01);
      // Room on the right for the node's label.
      pos[i].x = Math.min(width - 70, Math.max(30, pos[i].x + (disp[i].x / d) * Math.min(d, temperature)));
      pos[i].y = Math.min(height - 20, Math.max(20, pos[i].y + (disp[i].y / d) * Math.min(d, temperature)));
    }
    temperature *= 0.97;
  }
  return pos;
}
