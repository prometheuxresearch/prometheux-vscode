// Pinned results: the rows a predicate is expected to have, kept next to the
// Vadalog file in `<name>.expected.json` so they can be reviewed and versioned.
// Live results and the Test panel compare against them. No `vscode` import.
import * as fs from "node:fs";
import * as path from "node:path";
import { diffRows, type RowDiff } from "./liveDiff";

export interface Expected {
  columns: string[];
  /** Sorted (see `canonical`), so the file diffs cleanly. */
  rows: unknown[][];
  pinnedAt: string;
}

export interface ExpectationsFile {
  version: 1;
  predicates: Record<string, Expected>;
}

/** Most rows pinned for one predicate; more is a dataset, not an expectation. */
export const MAX_PINNED_ROWS = 10_000;

/** `dir/report.vada` → `dir/report.expected.json`. */
export function expectationsPath(vadaPath: string): string {
  const ext = path.extname(vadaPath);
  return path.join(path.dirname(vadaPath), `${path.basename(vadaPath, ext)}.expected.json`);
}

/** The Vadalog file an expectations file belongs to (`.vada`, else `.vadalog`, when it exists). */
export function vadaPathOf(expectedPath: string): string | undefined {
  const base = expectedPath.replace(/\.expected\.json$/, "");
  return [`${base}.vada`, `${base}.vadalog`].find((p) => fs.existsSync(p));
}

/** Rows in a stable order: by their JSON text. */
export function canonical(rows: unknown[][]): unknown[][] {
  return rows
    .map((r) => [JSON.stringify(r), r] as const)
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([, r]) => r);
}

export function readExpectations(vadaPath: string): ExpectationsFile | undefined {
  try {
    const parsed = JSON.parse(fs.readFileSync(expectationsPath(vadaPath), "utf8")) as ExpectationsFile;
    return parsed && typeof parsed.predicates === "object" ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/** Pin (or re-pin) `name`'s rows; `rows` undefined removes the expectation. Returns the file written. */
export function writeExpectation(vadaPath: string, name: string, columns: string[], rows: unknown[][] | undefined, now = new Date()): string {
  const file = readExpectations(vadaPath) ?? { version: 1, predicates: {} };
  if (rows) file.predicates[name] = { columns, rows: canonical(rows), pinnedAt: now.toISOString() };
  else delete file.predicates[name];
  const target = expectationsPath(vadaPath);
  if (!Object.keys(file.predicates).length) {
    fs.rmSync(target, { force: true });
    return target;
  }
  const sorted: ExpectationsFile = { version: 1, predicates: Object.fromEntries(Object.entries(file.predicates).sort(([a], [b]) => a.localeCompare(b))) };
  fs.writeFileSync(target, `${JSON.stringify(sorted, null, 1)}\n`);
  return target;
}

export interface Verdict {
  ok: boolean;
  /** Rows there but not expected (`added`) and expected but missing (`removed`). */
  diff: RowDiff;
  /** "as expected", "+2 −1 vs expected". */
  label: string;
}

/** How `actual` rows compare with what was pinned. */
export function verdict(expected: Expected, actual: unknown[][]): Verdict {
  const diff = diffRows(expected.rows, actual, true);
  const parts: string[] = [];
  if (diff.added.length) parts.push(`+${diff.added.length.toLocaleString()}`);
  if (diff.removed.length) parts.push(`−${diff.removed.length.toLocaleString()}`);
  const ok = !parts.length;
  return { ok, diff, label: ok ? "as expected" : `${parts.join(" ")} vs expected` };
}

/** Rows as text for a diff view: one row per line, in the canonical order. */
export function rowsText(columns: string[], rows: unknown[][]): string {
  return [columns.join(", "), ...canonical(rows).map((r) => JSON.stringify(r))].join("\n") + "\n";
}
