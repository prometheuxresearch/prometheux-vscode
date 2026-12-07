// Completion for osdk binds, without the vscode API so it runs in unit tests. The object types
// and actions come from the ontology metadata `foundry generate-osdk` writes; the bind lines come
// from the SDK's osdkBindFor, the same as `pnpm vadalog:bind` in a Foundry repository.
import { metadataFromOsdkOutput, type OntologyMetadata, osdkBindFor } from "@pmtx/chain/foundry";

/** An object type a bind reads, or an action it calls, with the columns its @schema lists. */
export interface OsdkTarget {
  apiName: string;
  /** The last segment of the API name, which is what people type. */
  name: string;
  kind: "objectType" | "action";
  /** The predicate osdkBindFor names it, used when the bind has none yet. */
  predicate: string;
  columns: string[];
}

/** The cursor in the target argument of `@bind("<predicate>", "osdk", "<rid>", "<target>`. */
export interface OsdkBindSlot {
  /** The predicate typed in the first argument; empty when it is still blank. */
  predicate: string;
  /** Offset in the line where the predicate's quotes open, to fill a blank one. */
  predicateOffset: number;
  /** Offset in the line where the target typed so far starts. */
  targetOffset: number;
}

/** What accepting a target writes. Offsets are in the line; lines are without a newline. */
export interface OsdkBindCompletion {
  /** Replace from `slot.targetOffset` to here (the cursor, or the end of the bind's tail). */
  replaceEnd: number;
  insertText: string;
  /** Written as a line of its own after the bind when the tail is not replaced. */
  schemaAfter?: string;
  /** Written as a line of its own before the bind: an action's @output. */
  outputBefore?: string;
  /** Written at `slot.predicateOffset` when the predicate was blank. */
  predicate?: string;
}

const SLOT = /@bind\(\s*"([^"]*)"\s*,\s*"osdk"\s*,\s*"[^"]*"\s*,\s*"([^"]*)$/d;
/** What an editor leaves after the cursor in an unfinished bind: auto-closed quote and parenthesis. */
const BIND_TAIL = /^"?\s*\)?\s*\.?\s*$/;

/** The metadata of a `generate-osdk` output file, keyed by API name. */
export function readOsdkMetadata(json: unknown): OntologyMetadata {
  // The completion never writes the RID, and an offline build may not record one.
  return metadataFromOsdkOutput(json, { ontologyRid: "" });
}

/** Every object type and action of the ontology, sorted by API name. */
export function osdkTargets(metadata: OntologyMetadata): OsdkTarget[] {
  return [...Object.keys(metadata.objectTypes), ...Object.keys(metadata.actionTypes)]
    .sort()
    .map((apiName) => {
      const bind = osdkBindFor(metadata, apiName);
      return {
        apiName,
        name: apiName.split(".").pop() ?? apiName,
        kind: bind.kind,
        predicate: bind.predicate,
        columns: bind.columns,
      };
    });
}

/** The osdk bind the cursor is naming the target of, from the line up to the cursor. */
export function osdkBindSlot(linePrefix: string): OsdkBindSlot | undefined {
  const match = SLOT.exec(linePrefix);
  const predicate = match?.indices?.[1];
  const target = match?.indices?.[2];
  if (!match || !predicate || !target) return undefined;
  return { predicate: match[1] ?? "", predicateOffset: predicate[0], targetOffset: target[0] };
}

/**
 * The edit for choosing `target` in `slot`. The bind's tail is rewritten with the @schema line
 * after it when it is only what the editor auto-closed; otherwise the @schema goes on a line of
 * its own. Nothing already in the program is repeated: no @schema or @output the predicate has.
 */
export function osdkBindCompletion(
  line: string,
  cursor: number,
  slot: OsdkBindSlot,
  target: OsdkTarget,
  program: string,
): OsdkBindCompletion {
  const predicate = slot.predicate || target.predicate;
  const schema = annotated(program, "schema", predicate)
    ? undefined
    : `@schema("${predicate}", "[${target.columns.map((column) => `'${column}'`).join(",")}]").`;
  const output =
    target.kind === "action" && !annotated(program, "output", predicate)
      ? `@output("${predicate}").`
      : undefined;
  const filled = slot.predicate ? {} : { predicate };
  const tail = line.slice(cursor);
  if (!BIND_TAIL.test(tail)) {
    return { replaceEnd: cursor, insertText: target.apiName, schemaAfter: schema, outputBefore: output, ...filled };
  }
  const closed = `${target.apiName}").`;
  return {
    replaceEnd: line.length,
    insertText: schema ? `${closed}\n${schema}` : closed,
    outputBefore: output,
    ...filled,
  };
}

function annotated(program: string, annotation: string, predicate: string): boolean {
  const escaped = predicate.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`@${annotation}\\(\\s*"${escaped}"`).test(program);
}
