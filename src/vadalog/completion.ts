// Vadalog code completion. Keywords, annotations, built-in functions and graph
// primitives are sourced from the authoritative Vadalog reference in the
// `prometheux/docs` repo (vadalog-reference.js). Keep this list in sync with the
// grammar when the reference changes. Predicate suggestions are read from the
// open document, so they always match what the user is writing.
import * as vscode from "vscode";
import { osdkBindSlot } from "./osdkBinds";

/** One completion entry: `label` is matched/shown, `insert` is the snippet body. */
interface Entry {
  label: string;
  /** Snippet inserted (without the leading `@` or `#`, which the context adds). */
  insert: string;
  detail: string;
  /** Open the suggestions again once inserted, for a snippet that ends in a completable slot. */
  suggest?: boolean;
}

/** Annotations, offered after `@`. The `@` is added by the caller via the range. */
const ANNOTATIONS: Entry[] = [
  { label: "@output", insert: 'output("$1").', detail: "stream a predicate's results" },
  { label: "@bind", insert: 'bind("$1","$2","$3","$4").', detail: "bind a predicate to a data source (read/write)" },
  {
    label: "@bind osdk",
    insert: 'bind("", "osdk", "{{ONTOLOGY}}", "$0").',
    detail: "read a Foundry object type or call an action; lists the workspace ontology's names",
    suggest: true,
  },
  { label: "@qbind", insert: 'qbind("$1","$2","$3","$4").', detail: "bind with a custom SQL/Cypher query" },
  { label: "@post", insert: 'post("$1","$2").', detail: "post-processing: orderby, limit, max, min, argmax, argmin, unique, certain" },
  { label: "@param", insert: 'param("$1", $2).', detail: "declare a parameter" },
  { label: "@parallelism", insert: "parallelism($1).", detail: "number of evaluation partitions" },
  { label: "@decimalDigits", insert: "decimalDigits($1).", detail: "decimal places kept when rounding aggregations" },
  { label: "@explain", insert: 'explain("console").', detail: "explain why derived facts hold (provenance)" },
  { label: "@schema", insert: "schema(\"$1\",\"['$2']\").", detail: "schema: field names (types optional)" },
  { label: "@mapping", insert: 'mapping("$1","$2").', detail: "field mapping" },
  { label: "@model", insert: "model(\"$1\",\"['$2']\").", detail: "alias of @schema (prefer @schema)" },
];

/** Graph primitives, skolem and booleans, offered after `#`. */
const HASH: Entry[] = [
  { label: "#TC", insert: "TC($1)", detail: "transitive closure — edge(From, To)" },
  { label: "#ASP", insert: "ASP($1)", detail: "all shortest paths — edge(From, To, Weight)" },
  { label: "#PATHS", insert: "PATHS($1)", detail: "paths; options: visited, self_loops, max_depth" },
  { label: "#CC", insert: "CC($1)", detail: "connected components" },
  { label: "#WCC", insert: "WCC($1)", detail: "weakly connected components" },
  { label: "#DC", insert: "DC($1)", detail: "degree centrality; type=in|out|total" },
  { label: "#BC", insert: "BC($1)", detail: "betweenness centrality; sample=N" },
  { label: "#PR", insert: "PR($1)", detail: "PageRank; damping, tolerance" },
  { label: "#SSSP", insert: 'SSSP($1, "source=$2")', detail: "single-source shortest path" },
  { label: "#BFS", insert: "BFS($1)", detail: "breadth-first search → (Node, Level)" },
  { label: "#TRI", insert: "TRI($1)", detail: "triangle enumeration" },
  { label: "#LLM", insert: 'LLM($1, "$2")', detail: "relation-level LLM operator (batch)" },
  { label: "#T", insert: "T", detail: "boolean true" },
  { label: "#F", insert: "F", detail: "boolean false" },
  { label: "#f", insert: "f($1)", detail: "skolem: unique id from inputs" },
  { label: "#sk", insert: "sk($1)", detail: "skolem: unique id from inputs" },
];

/** Bare (non-namespaced) functions and operators. */
const FUNCTIONS: Entry[] = [
  // Monotonic aggregations (and their plain aliases)
  ...fns("aggregation", ["msum", "mprod", "mcount", "mmax", "mmin", "mavg", "mmedian", "munion", "maxcount", "vsum", "set", "list", "sum", "prod", "count", "avg", "min", "max"]),
  // Strings
  ...fns("string function", ["substring", "contains", "contains_any", "starts_with", "ends_with", "concat", "concat_ws", "string_length", "strlen", "to_lower", "to_upper", "split", "index_of", "replace", "join", "strip", "trim", "rlike", "is_empty"]),
  // Logical
  ...fns("logical function", ["and", "or", "not", "xor", "nand", "nor", "xnor", "if", "implies", "iff"]),
  // Casting / conversion
  ...fns("type cast", ["as_string", "as_int", "as_double", "as_long", "as_float", "as_boolean", "as_date", "as_timestamp", "as_json", "as_list", "as_set", "as_struct"]),
  // Null / util / intervals
  ...fns("built-in", ["is_null", "is_not_null", "mask", "uuid", "monotonically_increasing_id", "struct", "transform", "filter", "between", "_between", "between_", "_between_"]),
];

/** Namespaced function families (full `namespace:function` labels). */
const NAMESPACES: Record<string, string[]> = {
  math: ["mod", "abs", "round", "bround", "ceil", "floor", "sqrt", "pow", "exp", "log", "log10", "min", "max", "sin", "cos", "tan", "uniform", "rand", "PI", "E"],
  hash: ["hash", "sha1", "md5", "sha2"],
  date: ["current_date", "current_timestamp", "next_day", "prev_day", "add", "sub", "diff", "to_timestamp", "format", "spec_day", "year", "month", "day", "day_of_week", "to_date", "seconds_of_day", "nanos_of_day", "add_seconds", "at_time", "convert_zone"],
  null: ["null", "isnull", "ifnull", "coalesce"],
  similarity: ["levenshtein", "levenshtein_sim", "jaro_winkler", "jaccard", "cosine_sim"],
  embeddings: ["vectorize"],
  vector: ["add", "sub", "mul", "scale", "dot", "sum", "matvec", "tmatvec", "outer", "fill", "onehot", "randn", "argmax"],
  collections: ["add", "contains", "contains_all", "difference", "distinct", "explode", "filter", "flatten", "get", "intersection", "is_empty", "remove", "remove_nulls", "shuffle", "size", "slice", "sort", "sub_array", "transform", "union"],
  struct: ["get"],
  utils: ["phone_number"],
  llm: ["generate"],
};

/** Word operators that read as keywords in a rule body. */
const KEYWORDS = ["not", "in"];

function fns(detail: string, names: string[]): Entry[] {
  return names.map((label) => ({ label, insert: `${label}($0)`, detail }));
}

/** `namespace:function` entries, built from NAMESPACES. */
function namespacedEntries(): Entry[] {
  const entries: Entry[] = [];
  for (const [ns, names] of Object.entries(NAMESPACES)) {
    for (const name of names) {
      const full = `${ns}:${name}`;
      entries.push({ label: full, insert: `${full}($0)`, detail: `${ns}: namespace` });
    }
  }
  return entries;
}

function item(entry: Entry, kind: vscode.CompletionItemKind, range?: vscode.Range): vscode.CompletionItem {
  const completion = new vscode.CompletionItem(entry.label, kind);
  completion.insertText = new vscode.SnippetString(entry.insert);
  completion.detail = entry.detail;
  if (range) completion.range = range;
  if (entry.suggest) completion.command = { command: "editor.action.triggerSuggest", title: "Suggest" };
  return completion;
}

/** Lowercase atom names used in the document (rule heads and facts), as predicate suggestions. */
function documentPredicates(document: vscode.TextDocument): string[] {
  const text = document.getText();
  const names = new Set<string>();
  for (const match of text.matchAll(/(?:^|[\s,(:-])([a-z][A-Za-z0-9_]*)\s*\(/g)) {
    names.add(match[1]);
  }
  // Drop names that are really built-in functions, so predicates and functions do not clash.
  const builtins = new Set([...FUNCTIONS.map((f) => f.label), ...KEYWORDS]);
  return [...names].filter((name) => !builtins.has(name)).sort();
}

const completionProvider: vscode.CompletionItemProvider = {
  provideCompletionItems(document, position) {
    const prefix = document.lineAt(position).text.slice(0, position.character);

    // After `@`: annotations only, replacing the `@word` already typed.
    const annotation = prefix.match(/@\w*$/);
    if (annotation) {
      const range = new vscode.Range(position.translate(0, -annotation[0].length), position);
      return ANNOTATIONS.map((entry) => item(entry, vscode.CompletionItemKind.Keyword, range));
    }

    // In the target of an osdk bind: the ontology's names, from osdkCompletion.
    if (osdkBindSlot(prefix)) return undefined;

    // After `#`: graph primitives, skolem and booleans, replacing the `#word`.
    const hash = prefix.match(/#\w*$/);
    if (hash) {
      const range = new vscode.Range(position.translate(0, -hash[0].length), position);
      return HASH.map((entry) => item(entry, vscode.CompletionItemKind.Function, range));
    }

    // Otherwise: functions, namespaced functions, keywords and the document's predicates.
    const items: vscode.CompletionItem[] = [
      ...FUNCTIONS.map((entry) => item(entry, vscode.CompletionItemKind.Function)),
      ...namespacedEntries().map((entry) => item(entry, vscode.CompletionItemKind.Method)),
      ...KEYWORDS.map((label) => new vscode.CompletionItem(label, vscode.CompletionItemKind.Keyword)),
    ];
    for (const name of documentPredicates(document)) {
      const completion = new vscode.CompletionItem(name, vscode.CompletionItemKind.Class);
      completion.detail = "predicate (this file)";
      items.push(completion);
    }
    return items;
  },
};

/** Every function name of the dialect, bare and `namespace:function`. */
export function dialectFunctionNames(): string[] {
  return [...FUNCTIONS.map((f) => f.label), ...Object.entries(NAMESPACES).flatMap(([ns, names]) => names.map((n) => `${ns}:${n}`))];
}

/** Every annotation name, without the `@`. */
export function annotationNames(): string[] {
  return [...new Set(ANNOTATIONS.map((a) => a.label.replace(/^@/, "").split(" ")[0]))];
}

/** Whether `name` is a function of the Prometheux dialect (bare or `namespace:function`). */
export function isDialectFunction(name: string): boolean {
  const [ns, fn] = name.includes(":") ? name.split(":", 2) : [undefined, name];
  if (ns) return NAMESPACES[ns]?.includes(fn) ?? false;
  return FUNCTIONS.some((entry) => entry.label === name);
}

/** Register Vadalog completion for `.vada` / `.vadalog` documents. */
export function registerVadalogCompletion(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.languages.registerCompletionItemProvider("vadalog", completionProvider, "@", "#", ":"),
  );
}
