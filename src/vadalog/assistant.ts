// Thin client for the Vadalog AI service (the vadalog-chat-api reachable at
// https://vadalog.onpx.ai). This is NOT the Prometheux platform and NOT Foundry:
// it is an auxiliary code-generation service whose ~80 KB system prompt stays
// server-side (the IP never ships to the client — only the request and the
// generated program cross the wire). Like src/foundry/client.ts it is its own
// small client, not the prometheux-chain SDK.
import * as vscode from "vscode";
import type { RunResult } from "./toolText";

export type { RunResult } from "./toolText";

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

/** Runs a program on the active account's engine (the same place the Run button uses). */
export type ProgramRunner = (program: string) => Promise<RunResult>;

/** What the Vadalog tools run and validate on, and how they name it to the agent. */
export interface AssistantBackend {
  validate?: ProgramValidator;
  run?: ProgramRunner;
  /** Where `run` sends a program, e.g. "Acme (Palantir Foundry · acme.example.com)". */
  runTarget: () => string;
  /** Where `validate` checks a program. */
  validateTarget: () => string;
}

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
