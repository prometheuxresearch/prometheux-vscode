// Where ▶ Run sends a workspace Vadalog file: on vadalog-lite locally, or on
// the active account's platform. Rules in `prometheux.run.targets` map paths
// (relative to the workspace folder, with * ** ? globs) to a target; an exact
// path beats any glob, then the longest pattern wins. No `vscode` import.

export type RunTarget = "local" | "platform";

export interface TargetDecision {
  target: RunTarget;
  /** The rule that decided, or undefined for the default. */
  rule?: string;
}

function globToRegExp(glob: string): RegExp {
  let out = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === "*" && glob[i + 1] === "*") {
      const slash = glob[i + 2] === "/";
      out += slash ? "(?:.*/)?" : ".*";
      i += slash ? 2 : 1;
    } else if (c === "*") out += "[^/]*";
    else if (c === "?") out += "[^/]";
    else out += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${out}$`);
}

const isGlob = (pattern: string) => /[*?]/.test(pattern);

export function targetFor(relativePath: string, rules: Record<string, unknown>, fallback: RunTarget): TargetDecision {
  const path = relativePath.replace(/\\/g, "/").replace(/^\.\//, "");
  let best: { rule: string; target: RunTarget; score: number } | undefined;
  for (const [rule, target] of Object.entries(rules)) {
    if (target !== "local" && target !== "platform") continue;
    const pattern = rule.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/$/, "/**");
    if (!globToRegExp(pattern).test(path)) continue;
    const score = (isGlob(pattern) ? 0 : 1_000_000) + pattern.length;
    if (!best || score > best.score) best = { rule, target, score };
  }
  return best ? { target: best.target, rule: best.rule } : { target: fallback };
}

/** The rules for a file's enclosing folders, innermost first: "a/b/c.vada" → ["a/b/**", "a/**"]. */
export function folderRules(relativePath: string): string[] {
  const parts = relativePath.replace(/\\/g, "/").split("/").slice(0, -1);
  return parts.map((_, i) => `${parts.slice(0, parts.length - i).join("/")}/**`);
}

/** The rule for every file of the workspace. */
export const WORKSPACE_RULE = "**";
