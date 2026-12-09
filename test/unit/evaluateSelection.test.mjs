// Unit tests for src/run/evaluateSelection.ts (bundled to out/unit/evaluateSelection.cjs by `npm run test:unit`).
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const { selectionProbe } = createRequire(import.meta.url)("../../out/unit/evaluateSelection.cjs");

const text = 'price(X, Z, P) <- price(X, Y, P1), flight(Y, Z, P2), P = P1 + P2.\n@output("price").\n';
const at = (s) => [text.indexOf(s), text.indexOf(s) + s.length];

test("a selection of body atoms: one column per variable", () => {
  const probe = selectionProbe(text, ...at("price(X, Y, P1), flight(Y, Z, P2)"));
  assert.deepEqual(probe.columns, ["X", "Y", "P1", "Z", "P2"]);
  assert.equal(probe.rule, "selection(X, Y, P1, Z, P2) <- price(X, Y, P1), flight(Y, Z, P2).");
});

test("trailing commas and a leading arrow are tolerated; a whole rule evaluates its body", () => {
  assert.equal(selectionProbe(text, ...at("<- price(X, Y, P1),")).rule, "selection(X, Y, P1) <- price(X, Y, P1).");
  const whole = selectionProbe(text, 0, text.indexOf("\n"));
  assert.deepEqual(whole.items, ["price(X, Y, P1)", "flight(Y, Z, P2)", "P = P1 + P2"]);
});

test("no selection: the body item under the cursor", () => {
  assert.equal(selectionProbe(text, text.indexOf("flight") + 3, text.indexOf("flight") + 3).rule, "selection(Y, Z, P2) <- flight(Y, Z, P2).");
  assert.throws(() => selectionProbe(text, 2, 2), /cursor in a rule's body/);
});

test("constants stay; a condition alone is refused; the name avoids clashes", () => {
  const t = 'selection(1).\ncheapest("LON", "ROM", 210).\nr(C) <- cheapest("LON", C, P), P < 150.\n';
  const probe = selectionProbe(t, t.indexOf('cheapest("LON", C'), t.indexOf(", P < 150"));
  assert.equal(probe.rule, 'selection_2(C, P) <- cheapest("LON", C, P).');
  assert.throws(() => selectionProbe(t, t.indexOf("P < 150"), t.indexOf("P < 150") + 7), /at least one atom/);
});
