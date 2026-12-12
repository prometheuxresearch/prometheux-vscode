// Thin client for the Vadalog AI service (the vadalog-chat-api reachable at
// https://vadalog.onpx.ai). This is NOT the Prometheux platform and NOT Foundry:
// it is an auxiliary code-generation service whose ~80 KB system prompt stays
// server-side (the IP never ships to the client — only the request and the
// generated program cross the wire). Like src/foundry/client.ts it is its own
// small client, not the prometheux-chain SDK.
//
// The model comes from the tool call or the `prometheux.assistant.model` setting. Models
// other than the service's default need a Prometheux service key, kept in SecretStorage
// under the service URL it was set for, so it is only ever sent to that URL.
import * as vscode from "vscode";
import { listServiceModels, requestVadalog, type ServiceModels } from "./service";
import type { RunResult } from "./toolText";

export type { RunResult } from "./toolText";

export interface VadalogGeneration {
  /** First fenced code block of the answer: a runnable Vadalog program (or undefined). */
  code: string | undefined;
  /** The full assistant answer (prose + code) as returned by the service. */
  response: string;
  /** Model that produced it, e.g. "anthropic:claude-haiku-5-5". */
  model?: string;
}

const DEFAULT_URL = "https://vadalog.onpx.ai";
const KEY_PREFIX = "prometheux.assistant.key:";
const KEY_HINT = 'Run "Prometheux: Set Vadalog Assistant Key" with a Prometheux service key that allows this model.';

let secrets: vscode.SecretStorage | undefined;

/** Give the assistant the extension's SecretStorage, where the service key lives. */
export function useAssistantSecrets(storage: vscode.SecretStorage): void {
  secrets = storage;
}

/** The service base URL, from the `prometheux.assistant.url` setting or the default. */
export function assistantUrl(): string {
  const configured = vscode.workspace.getConfiguration("prometheux").get<string>("assistant.url");
  return (configured?.trim() || DEFAULT_URL).replace(/\/+$/, "");
}

/** The `prometheux.assistant.model` setting; undefined uses the service's default model. */
export function assistantModel(): string | undefined {
  return vscode.workspace.getConfiguration("prometheux").get<string>("assistant.model")?.trim() || undefined;
}

/** The service key set for the current service URL. */
export async function assistantKey(): Promise<string | undefined> {
  return (await secrets?.get(KEY_PREFIX + assistantUrl())) || undefined;
}

/** Store (or, with an empty key, remove) the service key for the current service URL. */
export async function setAssistantKey(key: string | undefined): Promise<void> {
  if (!secrets) throw new Error("The extension is not activated.");
  const id = KEY_PREFIX + assistantUrl();
  if (key?.trim()) await secrets.store(id, key.trim());
  else await secrets.delete(id);
}

/** The service's models, and which of them the stored key (or no key) may use. */
export async function assistantModels(): Promise<ServiceModels> {
  return listServiceModels(assistantUrl(), await assistantKey(), KEY_HINT);
}

/** Turn a natural-language request into a runnable Vadalog program. */
export async function generateVadalog(
  query: string,
  options: { context?: string; model?: string; signal?: AbortSignal } = {},
): Promise<VadalogGeneration> {
  const answer = await requestVadalog(assistantUrl(), query, {
    context: options.context,
    model: options.model?.trim() || assistantModel(),
    key: await assistantKey(),
    signal: options.signal,
    keyHint: KEY_HINT,
  });
  return { code: answer.code, response: answer.response, model: answer.model };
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
  options: { context?: string; model?: string; signal?: AbortSignal; validate?: ProgramValidator } = {},
): Promise<ValidatedGeneration> {
  const config = vscode.workspace.getConfiguration("prometheux");
  const autoValidate = config.get<boolean>("assistant.autoValidate", true);
  const maxAttempts = Math.max(0, config.get<number>("assistant.maxFixAttempts", 2));

  let gen = await generateVadalog(query, { context: options.context, model: options.model, signal: options.signal });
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
      { context: options.context, model: options.model, signal: options.signal },
    );
  }
  return { ...gen, valid: false, validationError: lastError };
}
