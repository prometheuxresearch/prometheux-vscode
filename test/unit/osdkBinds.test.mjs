// Unit tests for src/vadalog/osdkBinds.ts (bundled to out/unit/osdkBinds.cjs by `npm run test:unit`):
// the osdk bind completion, from generate-osdk metadata to the lines it writes.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const { osdkBindCompletion, osdkBindSlot, osdkTargets, readOsdkMetadata } = createRequire(import.meta.url)(
  "../../out/unit/osdkBinds.cjs",
);

const NS = "com.example.";
const string = { dataType: { type: "string" } };
const metadata = readOsdkMetadata({
  objectTypes: {
    [`${NS}lot`]: {
      objectType: { apiName: `${NS}lot`, primaryKey: "id", properties: { quantity: string, id: string } },
    },
  },
  actionTypes: {
    [`${NS}close-lot`]: {
      actionType: {
        apiName: `${NS}close-lot`,
        parameters: {
          reason: string,
          lot: { required: true, dataType: { type: "object", objectTypeApiName: `${NS}lot` } },
          closedOn: { required: true, ...string },
        },
      },
    },
  },
});
const [closeLot, lot] = osdkTargets(metadata);

test("lists object types and actions with the columns their @schema takes", () => {
  assert.deepEqual(lot, {
    apiName: `${NS}lot`, name: "lot", kind: "objectType", predicate: "lot", columns: ["id", "quantity"],
  });
  assert.deepEqual(closeLot, {
    apiName: `${NS}close-lot`, name: "close-lot", kind: "action", predicate: "closeLot",
    columns: ["lot", "closedOn", "reason"],
  });
});

test("completes only the target argument of an osdk bind", () => {
  const typing = '@bind("held", "osdk", "{{ONTOLOGY}}", "com.ex';
  assert.deepEqual(osdkBindSlot(typing), {
    predicate: "held", predicateOffset: typing.indexOf("held"), targetOffset: typing.indexOf("com.ex"),
  });
  assert.equal(osdkBindSlot('@bind("held", "osdk", "{{ONTOLOGY}}'), undefined);
  assert.equal(osdkBindSlot('@bind("held", "csv", "/tmp", "file'), undefined);
});

test("closes the bind and writes its @schema under the predicate the program chose", () => {
  const line = '@bind("held", "osdk", "{{ONTOLOGY}}", "lo")';
  const cursor = line.length - 2;
  const edit = osdkBindCompletion(line, cursor, osdkBindSlot(line.slice(0, cursor)), lot, line);
  assert.deepEqual(edit, {
    replaceEnd: line.length,
    insertText: `${NS}lot").\n@schema("held", "['id','quantity']").`,
    outputBefore: undefined,
  });
});

test("an action gets its @output, and a blank predicate is named after the action", () => {
  const line = '@bind("", "osdk", "{{ONTOLOGY}}", "';
  const edit = osdkBindCompletion(line, line.length, osdkBindSlot(line), closeLot, line);
  assert.equal(edit.outputBefore, '@output("closeLot").');
  assert.equal(edit.predicate, "closeLot");
  assert.equal(edit.insertText, `${NS}close-lot").\n@schema("closeLot", "['lot','closedOn','reason']").`);
});

test("repeats no annotation the program has, and leaves a tail it does not recognise", () => {
  const program = '@output("done").\n@schema("done", "[\'lot\']").\n@bind("done", "osdk", "r", "x") % note';
  const line = '@bind("done", "osdk", "r", "x") % note';
  const cursor = line.indexOf("x") + 1;
  const edit = osdkBindCompletion(line, cursor, osdkBindSlot(line.slice(0, cursor)), closeLot, program);
  assert.deepEqual(edit, {
    replaceEnd: cursor, insertText: `${NS}close-lot`, schemaAfter: undefined, outputBefore: undefined,
  });
});
