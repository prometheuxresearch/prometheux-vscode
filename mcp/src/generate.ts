// Generate Vadalog from the remote Vadalog AI service (vadalog.onpx.ai). The ~80 KB system
// prompt / reference stays server-side: only the request and the generated program cross the
// wire. No `vscode` import — this runs in a plain Node MCP server. Mirrors the extension's
// src/vadalog/assistant.ts generate-and-validate logic.
import { requestVadalog } from "../../src/vadalog/service";

/** Checks a program on an engine; returns the error message, or undefined when it is valid. */
export type Validator = (program: string) => Promise<string | undefined>;

export interface Generation {
  /** First fenced code block of the answer: a runnable Vadalog program (or undefined). */
  code?: string;
  /** The full assistant answer (prose + code). */
  response: string;
  /** Model that produced it. */
  model?: string;
  /** undefined = not validated; true/false = validated on the engine. */
  valid?: boolean;
  /** The engine's last validation error, when `valid` is false. */
  validationError?: string;
}

const KEY_HINT = "Set PROMETHEUX_ASSISTANT_KEY to a Prometheux service key that allows this model.";

/**
 * Generate a Vadalog program and, when a validator is given, validate it on the engine and ask
 * the service to self-correct validation errors (validation only — no execution, no writes).
 * `model` picks one of the service's models (GET /api/models); `key` is the Prometheux service
 * key that models other than the default need.
 */
export async function generateVadalog(
  baseUrl: string,
  query: string,
  options: {
    context?: string;
    model?: string;
    key?: string;
    validate?: Validator;
    maxFixAttempts?: number;
    signal?: AbortSignal;
  } = {},
): Promise<Generation> {
  const maxAttempts = Math.max(0, options.maxFixAttempts ?? 2);
  const ask = (text: string) =>
    requestVadalog(baseUrl, text, {
      context: options.context,
      model: options.model,
      key: options.key,
      signal: options.signal,
      keyHint: KEY_HINT,
    });
  let gen: Generation = await ask(query);
  if (!options.validate || !gen.code) return gen;

  let lastError: string | undefined;
  for (let attempt = 0; attempt <= maxAttempts; attempt++) {
    const code = gen.code;
    if (!code) break;
    let error: string | undefined;
    try {
      error = await options.validate(code);
    } catch {
      // Cannot validate (engine unreachable, bad token): return the program as-is.
      return gen;
    }
    if (!error) return { ...gen, valid: true };
    lastError = error;
    if (attempt === maxAttempts) break;
    gen = await ask(
      `The following Vadalog program failed validation on the engine with this error:\n${error}\n\n` +
        `Program:\n${code}\n\nReturn a corrected, runnable Vadalog program that fixes the error.`,
    );
  }
  return { ...gen, valid: false, validationError: lastError };
}
