// Resolves which engine run_vadalog / validation talk to, from environment variables. Two ways:
//   - Palantir Foundry: FOUNDRY_URL + FOUNDRY_TOKEN + FOUNDRY_ONTOLOGY (the Prometheux engine
//     deployed as a compute module, reached through Foundry's execute-query API). Reuses the
//     extension's FoundryClient, which has no `vscode` import.
//   - A raw engine REST endpoint: PROMETHEUX_ENGINE_URL (the px engine's /evaluateWithParams).
// If neither is set, run_vadalog is disabled (generate_vadalog still works without any engine).
import { FoundryClient } from "../../src/foundry/client";
import type { Validator } from "./generate";

export interface Engine {
  /** Human-readable target, for the startup log. */
  label: string;
  /** Validate a program; resolves to the error message or undefined when valid. */
  validate?: Validator;
  /** Run a program; resolves to a text rendering of its output rows. */
  run?: (program: string) => Promise<string>;
}

/** A compact, chat-friendly rendering of a run's output. */
function formatRows(
  resultSet: Record<string, unknown[]> | undefined,
  columnNames?: Record<string, string[]>,
  maxRows = 50,
): string {
  const sets = resultSet ?? {};
  const names = Object.keys(sets);
  if (names.length === 0) return "The program ran but produced no output rows.";
  const render = (value: unknown): string => (typeof value === "string" ? value : JSON.stringify(value));
  return names
    .map((name) => {
      const rows = (sets[name] ?? []) as unknown[];
      const columns = columnNames?.[name];
      const header = columns?.length ? `${name}(${columns.join(", ")})` : name;
      const shown = rows.slice(0, maxRows).map((row) => {
        const cells = Array.isArray(row) ? row : [row];
        return `  ${name}(${cells.map(render).join(", ")})`;
      });
      const more = rows.length > maxRows ? [`  … and ${rows.length - maxRows} more row(s)`] : [];
      return [`${header} — ${rows.length} row(s):`, ...shown, ...more].join("\n");
    })
    .join("\n\n");
}

/** Run against a raw engine REST endpoint (the px engine's /evaluateWithParams). */
async function runViaEngineRest(endpoint: string, program: string): Promise<string> {
  const base = endpoint.replace(/\/+$/, "");
  const body = `program=${encodeURIComponent(program)}&params=${encodeURIComponent("{}")}`;
  const response = await fetch(`${base}/evaluateWithParams`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!response.ok) throw new Error(`Engine run failed (HTTP ${response.status})`);
  const data =
    ((await response.json()) as { data?: { resultSet?: Record<string, unknown[]>; columnNames?: Record<string, string[]>; errorMessage?: string } })
      .data ?? {};
  if (data.errorMessage) throw new Error(String(data.errorMessage));
  return formatRows(data.resultSet, data.columnNames);
}

export function resolveEngine(env: NodeJS.ProcessEnv): Engine | undefined {
  const foundryUrl = env.FOUNDRY_URL?.trim();
  const foundryToken = env.FOUNDRY_TOKEN?.trim();
  const foundryOntology = env.FOUNDRY_ONTOLOGY?.trim();
  if (foundryUrl && foundryToken && foundryOntology) {
    const client = new FoundryClient({
      url: foundryUrl,
      token: foundryToken,
      ontology: foundryOntology,
      functionSuffix: env.FOUNDRY_FUNCTION_SUFFIX?.trim() || "PX",
    });
    return {
      label: `Palantir Foundry (${foundryUrl})`,
      validate: (program) => client.validate(program),
      run: async (program) => {
        const evaluation = await client.run(program);
        return formatRows(evaluation.resultSet, evaluation.columnNames);
      },
    };
  }

  const engineUrl = env.PROMETHEUX_ENGINE_URL?.trim();
  if (engineUrl) {
    return {
      label: `engine REST (${engineUrl})`,
      run: (program) => runViaEngineRest(engineUrl, program),
    };
  }

  return undefined;
}
