// "Did you mean …?" for quick fixes: the closest names to a misspelled one.
// No `vscode` import (unit-tested).

/** Edit distance with transpositions (Damerau-Levenshtein, optimal string alignment). */
export function distance(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/**
 * The candidates close enough to `name` to be what was meant, closest first (at most `limit`):
 * within 1 edit for short names, 2 from 5 letters, 3 from 10.
 */
export function closest(name: string, candidates: Iterable<string>, limit = 3): string[] {
  const allowed = name.length >= 10 ? 3 : name.length >= 5 ? 2 : 1;
  const lower = name.toLowerCase();
  return [...new Set(candidates)]
    .filter((c) => c !== name)
    .map((c) => ({ c, d: distance(lower, c.toLowerCase()) }))
    .filter((x) => x.d <= allowed)
    .sort((x, y) => x.d - y.d || x.c.localeCompare(y.c))
    .slice(0, limit)
    .map((x) => x.c);
}

/**
 * Where `word` appears as a whole word in the code of `text` (not in `%` comments; inside
 * strings too, for `@output("word")`): [line, column] pairs, 0-based.
 */
export function codeOccurrences(text: string, word: string): [number, number][] {
  const out: [number, number][] = [];
  const pattern = new RegExp(`(?<![A-Za-z0-9_])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9_])`, "g");
  text.split("\n").forEach((line, n) => {
    // The comment starts at the first % outside a string.
    let quote: string | undefined;
    let end = line.length;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (quote) {
        if (c === "\\") i++;
        else if (c === quote) quote = undefined;
      } else if (c === '"' || c === "'") quote = c;
      else if (c === "%") {
        end = i;
        break;
      }
    }
    for (const m of line.slice(0, end).matchAll(pattern)) out.push([n, m.index ?? 0]);
  });
  return out;
}
