// Client for the Vadalog AI service (the vadalog-chat-api at https://vadalog.onpx.ai), shared by
// the extension (assistant.ts) and the standalone MCP server (mcp/src/generate.ts). The ~80 KB
// system prompt stays on the service: only the request and the generated program cross the wire.
// Callers pick among the service's own models (GET /api/models); every model but the service's
// default needs a Prometheux service key. No `vscode` import: the MCP server and the unit tests
// bundle this file.

export interface ServiceRequest {
  context?: string;
  /** A model id or name from GET /api/models; empty uses the service's default model. */
  model?: string;
  /** A Prometheux service key (`pxv_...`); only models other than the default need one. */
  key?: string;
  signal?: AbortSignal;
}

export interface ServiceAnswer {
  /** First fenced code block of the answer: a runnable Vadalog program (or undefined). */
  code?: string;
  /** The full assistant answer (prose + code). */
  response: string;
  /** The model that actually answered, e.g. "anthropic:claude-opus-5-5". */
  model?: string;
}

export interface ServiceModel {
  id: string;
  provider: string;
  name: string;
  /** True when the caller (anonymous, or the key sent) may not use this model. */
  requires_key: boolean;
}

export interface ServiceModels {
  default: string;
  models: ServiceModel[];
}

interface ServiceResponse {
  response?: string;
  metadata?: { model?: string; model_id?: string };
}

interface ServiceError {
  error?: string;
  details?: string;
  available_models?: string[];
}

function base(url: string): string {
  return url.replace(/\/+$/, "");
}

function authHeaders(key?: string): Record<string, string> {
  return key ? { Authorization: `Bearer ${key}` } : {};
}

/**
 * Extract the Vadalog program from the answer. Tolerates an UNCLOSED final code fence: a very
 * large answer can be truncated mid-program (no closing ```), and we still want to surface it
 * rather than return nothing.
 */
export function extractCode(text: string): string | undefined {
  const closed = /```(?:vadalog|prolog)?\s*\n([\s\S]*?)```/.exec(text);
  if (closed) return closed[1].trim();
  const open = /```(?:vadalog|prolog)?\s*\n([\s\S]*)$/.exec(text);
  return open ? open[1].trim() : undefined;
}

/**
 * A readable error for a failed service call: the service's own explanation, the models the
 * caller may use when it named an unknown one, and `keyHint` (where to set a key) on a 401/403.
 */
export function serviceErrorMessage(status: number, body: string, keyHint?: string): string {
  let parsed: ServiceError = {};
  try {
    parsed = JSON.parse(body) as ServiceError;
  } catch {
    // Not JSON (a proxy error page): fall back to the raw text.
  }
  const detail = parsed.details || parsed.error || body.slice(0, 200);
  const available = parsed.available_models?.length ? ` Available models: ${parsed.available_models.join(", ")}.` : "";
  const hint = (status === 401 || status === 403) && keyHint ? ` ${keyHint}` : "";
  return `Vadalog assistant failed (HTTP ${status})${detail ? `: ${detail}` : ""}${available}${hint}`;
}

/** Ask the service for a Vadalog program. */
export async function requestVadalog(
  baseUrl: string,
  query: string,
  request: ServiceRequest & { keyHint?: string } = {},
): Promise<ServiceAnswer> {
  const model = request.model?.trim();
  const response = await fetch(`${base(baseUrl)}/api/vadalog`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authHeaders(request.key) },
    body: JSON.stringify({ query, context: request.context, ...(model ? { model } : {}) }),
    signal: request.signal,
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(serviceErrorMessage(response.status, body, request.keyHint));
  }
  const data = (await response.json()) as ServiceResponse;
  const text = data.response ?? "";
  return { code: extractCode(text), response: text, model: data.metadata?.model_id ?? data.metadata?.model };
}

/** The models the service offers, and which of them this caller (key or anonymous) may use. */
export async function listServiceModels(baseUrl: string, key?: string, keyHint?: string): Promise<ServiceModels> {
  const response = await fetch(`${base(baseUrl)}/api/models`, { headers: authHeaders(key) });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(serviceErrorMessage(response.status, body, keyHint));
  }
  return (await response.json()) as ServiceModels;
}
