// Generate Vadalog from the remote Vadalog AI service (vadalog.onpx.ai). The ~80 KB system
// prompt / reference stays server-side: only the request and the generated program cross the
// wire. No `vscode` import — this runs in a plain Node MCP server. Mirrors the extension's
// src/vadalog/assistant.ts generate-and-validate logic.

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

/**
 * Extract the Vadalog program from the answer. Tolerates an UNCLOSED final code fence: a very
 * large answer can be truncated mid-program (no closing ```), and we still want to surface it
 * rather than return nothing.
 */
function extractCode(text: string): string | undefined {
  const closed = /```(?:vadalog|prolog)?\s*\n([\s\S]*?)```/.exec(text);
  if (closed) return closed[1].trim();
  const open = /```(?:vadalog|prolog)?\s*\n([\s\S]*)$/.exec(text);
  return open ? open[1].trim() : undefined;
}

interface ServiceResponse {
  response?: string;
  metadata?: { model?: string };
  error?: string;
  details?: string;
}

async function callService(
  baseUrl: string,
  query: string,
  context?: string,
  signal?: AbortSignal,
): Promise<{ code?: string; response: string; model?: string }> {
  const response = await fetch(`${baseUrl.replace(/\/+$/, "")}/api/vadalog`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, context }),
    signal,
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`Vadalog assistant failed (HTTP ${response.status})${detail ? `: ${detail.slice(0, 200)}` : ""}`);
  }
  const data = (await response.json()) as ServiceResponse;
  const text = data.response ?? "";
  return { code: extractCode(text), response: text, model: data.metadata?.model };
}

/**
 * Generate a Vadalog program and, when a validator is given, validate it on the engine and ask
 * the service to self-correct validation errors (validation only — no execution, no writes).
 */
export async function generateVadalog(
  baseUrl: string,
  query: string,
  options: { context?: string; validate?: Validator; maxFixAttempts?: number; signal?: AbortSignal } = {},
): Promise<Generation> {
  const maxAttempts = Math.max(0, options.maxFixAttempts ?? 2);
  let gen = await callService(baseUrl, query, options.context, options.signal);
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
    gen = await callService(
      baseUrl,
      `The following Vadalog program failed validation on the engine with this error:\n${error}\n\n` +
        `Program:\n${code}\n\nReturn a corrected, runnable Vadalog program that fixes the error.`,
      options.context,
      options.signal,
    );
  }
  return { ...gen, valid: false, validationError: lastError };
}
