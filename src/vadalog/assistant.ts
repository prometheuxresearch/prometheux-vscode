// Thin client for the Vadalog AI service (the vadalog-chat-api reachable at
// https://vadalog.onpx.ai). This is NOT the Prometheux platform and NOT Foundry:
// it is an auxiliary code-generation service whose ~80 KB system prompt stays
// server-side (the IP never ships to the client — only the request and the
// generated program cross the wire). Like src/foundry/client.ts it is its own
// small client, not the prometheux-chain SDK.
import * as vscode from "vscode";

export interface VadalogGeneration {
  /** First fenced code block of the answer: a runnable Vadalog program (or undefined). */
  code: string | undefined;
  /** The full assistant answer (prose + code) as returned by the service. */
  response: string;
  /** Model that produced it, e.g. "claude-haiku-5-5". */
  model?: string;
}

const DEFAULT_URL = "https://vadalog.onpx.ai";
const CODE_BLOCK = /```(?:vadalog|prolog)?\s*\n([\s\S]*?)```/;

/** The service base URL, from the `prometheux.assistant.url` setting or the default. */
export function assistantUrl(): string {
  const configured = vscode.workspace.getConfiguration("prometheux").get<string>("assistant.url");
  return (configured?.trim() || DEFAULT_URL).replace(/\/+$/, "");
}

interface VadalogResponse {
  response?: string;
  metadata?: { model?: string };
  error?: string;
  details?: string;
}

/** Turn a natural-language request into a runnable Vadalog program. */
export async function generateVadalog(
  query: string,
  options: { context?: string; signal?: AbortSignal } = {},
): Promise<VadalogGeneration> {
  const response = await fetch(`${assistantUrl()}/api/vadalog`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, context: options.context }),
    signal: options.signal,
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`Vadalog assistant failed (HTTP ${response.status})${detail ? `: ${detail.slice(0, 200)}` : ""}`);
  }
  const data = (await response.json()) as VadalogResponse;
  const text = data.response ?? "";
  return { code: CODE_BLOCK.exec(text)?.[1]?.trim(), response: text, model: data.metadata?.model };
}

/** Checks a program on the active account's engine; returns the error or undefined if valid. */
export type ProgramValidator = (program: string) => Promise<string | undefined>;

/** Output predicates and their rows from running a program on the account's engine. */
export interface RunResult {
  resultSet?: Record<string, unknown[][]>;
  columnNames?: Record<string, string[]>;
}
/** Runs a program on the active account's engine (the same place the Run button uses). */
export type ProgramRunner = (program: string) => Promise<RunResult>;

/**
 * Runs a program directly against a raw engine REST endpoint (the px engine's
 * `/evaluateWithParams`), used when `prometheux.assistant.runEndpoint` is set to
 * point at an engine that is not modelled as an account (e.g. a local dev engine).
 */
export async function runViaEngineRest(
  endpoint: string,
  program: string,
  signal?: AbortSignal,
): Promise<RunResult> {
  const base = endpoint.replace(/\/+$/, "");
  const body = `program=${encodeURIComponent(program)}&params=${encodeURIComponent("{}")}`;
  const response = await fetch(`${base}/evaluateWithParams`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    signal,
  });
  if (!response.ok) throw new Error(`Engine run failed (HTTP ${response.status})`);
  const data = ((await response.json()) as { data?: { resultSet?: unknown; columnNames?: unknown; errorMessage?: string } })
    .data ?? {};
  if (data.errorMessage) throw new Error(String(data.errorMessage));
  return {
    resultSet: data.resultSet as Record<string, unknown[][]> | undefined,
    columnNames: data.columnNames as Record<string, string[]> | undefined,
  };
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

export interface ValidatedGeneration extends VadalogGeneration {
  /** undefined = not validated (disabled, no validator, or engine unreachable). */
  valid?: boolean;
  /** The engine's last validation error, when `valid` is false. */
  validationError?: string;
}

/**
 * Generate a program and, when a validator is given and `prometheux.assistant.autoValidate`
 * is on, validate it on the account's engine and ask the service to self-correct any
 * validation error (bounded by `prometheux.assistant.maxFixAttempts`). This only VALIDATES
 * (no execution, no writes) — running a program stays an explicit, user-confirmed action.
 */
export async function generateValidatedVadalog(
  query: string,
  options: { context?: string; signal?: AbortSignal; validate?: ProgramValidator } = {},
): Promise<ValidatedGeneration> {
  const config = vscode.workspace.getConfiguration("prometheux");
  const autoValidate = config.get<boolean>("assistant.autoValidate", true);
  const maxAttempts = Math.max(0, config.get<number>("assistant.maxFixAttempts", 2));

  let gen = await generateVadalog(query, { context: options.context, signal: options.signal });
  if (!options.validate || !autoValidate || !gen.code) return gen;

  let lastError: string | undefined;
  for (let attempt = 0; attempt <= maxAttempts; attempt++) {
    const code = gen.code;
    if (!code) break;
    let error: string | undefined;
    try {
      error = await options.validate(code);
    } catch {
      // Cannot validate (e.g. no active account, engine unreachable): return as-is.
      return gen;
    }
    if (!error) return { ...gen, valid: true };
    lastError = error;
    if (attempt === maxAttempts) break;
    gen = await generateVadalog(
      `The following Vadalog program failed validation on the engine with this error:\n${error}\n\n` +
        `Program:\n${code}\n\nReturn a corrected, runnable Vadalog program that fixes the error.`,
      { context: options.context, signal: options.signal },
    );
  }
  return { ...gen, valid: false, validationError: lastError };
}
