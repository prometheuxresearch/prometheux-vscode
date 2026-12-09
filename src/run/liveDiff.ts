// What an edit changed in a predicate's rows: compared with a baseline (the
// file as last saved). No `vscode` import.

export interface RowDiff {
  added: unknown[][];
  removed: unknown[][];
  /** False when either side was cut at the row cap: only the counts can be compared. */
  exact: boolean;
}

const key = (row: unknown[]) => JSON.stringify(row);

/** Rows in `after` and not `before` (added) and the other way round (removed). */
export function diffRows(before: unknown[][], after: unknown[][], exact = true): RowDiff {
  const old = new Map(before.map((r) => [key(r), r]));
  const now = new Set(after.map(key));
  return {
    added: after.filter((r) => !old.has(key(r))),
    removed: before.filter((r) => !now.has(key(r))),
    exact,
  };
}

/** "+2 −1", "+2", "−1", or "" when nothing changed; counts only when the diff is not exact. */
export function diffLabel(diff: RowDiff, countBefore: number, countAfter: number): string {
  if (!diff.exact) {
    const delta = countAfter - countBefore;
    return delta > 0 ? `+${delta.toLocaleString()}` : delta < 0 ? `−${(-delta).toLocaleString()}` : "";
  }
  const parts: string[] = [];
  if (diff.added.length) parts.push(`+${diff.added.length.toLocaleString()}`);
  if (diff.removed.length) parts.push(`−${diff.removed.length.toLocaleString()}`);
  return parts.join(" ");
}
