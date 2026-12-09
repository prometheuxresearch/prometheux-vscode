// samples/editor-tour shows what the local check and Go to Definition do; this keeps it honest.
// Each file's findings (with the cross-file rule the editor applies: a predicate another file of
// the tour defines is not "always empty") must match what its comments and the tour README say.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const { checkProgram } = require("../../out/unit/localCheck.cjs");
const { predicateDefinitions, definitionsOf } = require("../../out/unit/symbols.cjs");
const { assemble } = require("../../out/unit/localRun.cjs");

const BIN = process.env.VLITE_BIN || "vlite";
let available = true;
try {
  execFileSync(BIN, ["parse", "-"], { input: 'a(1). b(X) <- a(X). @output("b").' });
} catch {
  available = false;
}
const withVlite = { skip: available ? false : "vlite with `parse` is not installed" };

const ROOT = new URL("../../samples/editor-tour/", import.meta.url).pathname;
const files = ["good", "broken", "ownership", "network"].flatMap((dir) =>
  readdirSync(join(ROOT, dir)).filter((f) => f.endsWith(".vada")).map((f) => `${dir}/${f}`),
);
const text = Object.fromEntries(files.map((f) => [f, readFileSync(join(ROOT, f), "utf8")]));
const defined = Object.fromEntries(files.map((f) => [f, new Set(predicateDefinitions(text[f]).map((d) => d.name))]));

async function findings(file) {
  // As the editor does it: checked with the tour files it uses.
  const withFiles = async () => {
    const entry = { label: file, path: join(ROOT, file), text: text[file] };
    const definers = async (name) =>
      files.filter((f) => f !== file && defined[f].has(name)).map((f) => ({ label: f, path: join(ROOT, f), text: text[f] }));
    return (await assemble(BIN, entry, definers)).program;
  };
  const all = await checkProgram(BIN, text[file], undefined, withFiles);
  return all
    .filter((f) => !f.emptyPredicate || !files.some((g) => g !== file && defined[g].has(f.emptyPredicate)))
    .map((f) => ({ at: `${f.severity} ${f.line}:${f.col}`, text: f.unknownFunction ?? f.message }));
}

/** Each expected entry is "<severity> <line>:<col> <a word of the message>". */
function matches(actual, expected) {
  return (
    actual.length === expected.length &&
    expected.every((e, i) => {
      const [severity, at, ...word] = e.split(" ");
      return actual[i].at === `${severity} ${at}` && actual[i].text.includes(word.join(" "));
    })
  );
}

const EXPECTED = {
  "good/people.vada": [],
  "good/org.vada": [],
  "good/payroll.vada": [],
  "good/report.vada": [],
  "good/engine_only.vada": [
    "info 5:1 iceberg",
    "info 8:32 SQL rule bodies",
    "warning 11:51 as_date", // shown as information: as_date is in the completion catalogue
  ],
  "broken/missing_paren.vada": ["error 4:63 expected closing bracket"],
  "broken/arity.vada": ["error 4:1 used with 3 argument(s) here but 2 elsewhere"],
  "broken/variables.vada": ["warning 5:9 Boss in the head of lead is not bound", "warning 7:33 variable Salary appears only once"],
  "broken/typo_predicate.vada": ["warning 4:16 reprots_to has no facts and no rules"],
  "broken/typo_function.vada": ["warning 4:42 to_uper"],
  "broken/annotation.vada": ["error 4:1 @ouptut"],
  "ownership/inputs.vada": [],
  "ownership/control.vada": [],
  "ownership/flows.vada": [],
  "ownership/risk.vada": [],
  "network/rail.vada": [],
  "network/analysis.vada": [],
};

test("every tour file is listed here", () => {
  assert.deepEqual(files.slice().sort(), Object.keys(EXPECTED).sort());
});

for (const [file, expected] of Object.entries(EXPECTED)) {
  test(`tour: ${file}`, withVlite, async () => {
    const actual = await findings(file);
    assert.ok(matches(actual, expected), `${file}: ${JSON.stringify(actual, null, 1)}`);
  });
}

test("tour: Go to Definition targets across files", () => {
  const where = (name) =>
    files.flatMap((f) => definitionsOf(text[f], name).map((d) => `${f} ${d.kind}`));
  assert.deepEqual(where("employee"), ["good/people.vada bind"]);
  assert.deepEqual(where("works_in"), Array(7).fill("good/people.vada fact"));
  assert.deepEqual(where("reports_to"), ["good/org.vada rule", "good/org.vada rule"]);
  assert.deepEqual(where("payroll_under"), ["good/payroll.vada rule"]);
  assert.deepEqual(where("desk_exposure"), ["good/engine_only.vada rule"]);
  assert.deepEqual(where("reprots_to"), []);
});
