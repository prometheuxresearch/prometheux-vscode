// What the Vadalog tools (Cursor's MCP server, Copilot's language-model tools) answer the agent.
// Every answer names the account it ran or was validated on, so a program that went to the wrong
// account shows at once. No `vscode` import: the unit tests bundle this file.

/** Output predicates and their rows from running a program on the account's engine. */
export interface RunResult {
  resultSet?: Record<string, unknown[][]>;
  columnNames?: Record<string, string[]>;
}

export interface GenerationOutcome {
  code: string | undefined;
  response: string;
  model?: string;
  valid?: boolean;
  validationError?: string;
}

/** A compact, chat-friendly rendering of a run's output. */
export function formatRunResult(result: RunResult, maxRows = 20): string {
  const sets = result.resultSet ?? {};
  const names = Object.keys(sets);
  if (names.length === 0) return "The program ran but produced no output rows.";
  const render = (value: unknown): string => (typeof value === "string" ? value : JSON.stringify(value));
  return names
    .map((name) => {
      const rows = sets[name] ?? [];
      const columns = result.columnNames?.[name];
      const header = columns?.length ? `${name}(${columns.join(", ")})` : name;
      const shown = rows.slice(0, maxRows).map((row) => `  ${name}(${row.map(render).join(", ")})`);
      const more = rows.length > maxRows ? [`  … and ${rows.length - maxRows} more row(s)`] : [];
      return [`${header} — ${rows.length} row(s):`, ...shown, ...more].join("\n");
    })
    .join("\n\n");
}

export function runText(result: RunResult, target: string): string {
  return `Ran on ${target}.\n\n${formatRunResult(result)}`;
}

export function runFailedText(error: unknown, target: string): string {
  const message = error instanceof Error ? error.message : String(error);
  return `Run failed on ${target}: ${message}`;
}

export function generationText(generation: GenerationOutcome, target: string): string {
  const { code, response, model, valid, validationError } = generation;
  if (!code) return response || "No Vadalog program was generated.";
  let status = "";
  if (valid === true) status = ` — validated on ${target}`;
  if (valid === false) status = ` — did not pass validation on ${target}: ${validationError ?? "unknown error"}`;
  return `Generated Vadalog${model ? ` (via ${model})` : ""}${status}:\n\n\`\`\`vadalog\n${code}\n\`\`\``;
}
