// Unit tests for src/accounts/settledMemento.ts (bundled to out/unit/run.cjs by `npm run test:unit`):
// a read right after a write sees that write, even while VS Code briefly echoes an earlier one.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const { SettledMemento } = createRequire(import.meta.url)("../../out/unit/run.cjs");

// VS Code's global memento: the whole object is replaced when an earlier write is echoed back.
function echoingStorage() {
  let value = {};
  const writes = [];
  return {
    get: (key) => value[key],
    update: async (key, next) => {
      value = { ...value, [key]: next };
      writes.push(value);
    },
    echo: (index) => {
      value = writes[index];
    },
  };
}

test("a stale echo does not undo the last write: reads keep it until storage agrees", () => {
  let now = 0;
  const storage = echoingStorage();
  const memento = new SettledMemento(storage, 5_000, () => now);
  memento.update("accounts", ["globex"]);
  memento.update("active", "globex");
  storage.echo(0); // the echo of the first write: no "active" yet
  assert.deepEqual(memento.get("accounts"), ["globex"]);
  assert.equal(memento.get("active"), "globex");
  storage.echo(1); // storage caught up: reads come from storage again
  assert.equal(memento.get("active"), "globex");
  now = 1;
  storage.echo(0);
  assert.equal(memento.get("active"), undefined, "once settled, storage is the source again");
});

test("another window's later write wins once the own write is older than the settle time", () => {
  let now = 0;
  const storage = echoingStorage();
  const memento = new SettledMemento(storage, 5_000, () => now);
  memento.update("active", "mine");
  storage.update("active", "theirs");
  assert.equal(memento.get("active"), "mine");
  now = 5_000;
  assert.equal(memento.get("active"), "theirs");
});

test("defaults apply to missing keys, and to an own write of undefined", () => {
  const memento = new SettledMemento(echoingStorage());
  assert.deepEqual(memento.get("accounts", []), []);
  memento.update("active", undefined);
  assert.equal(memento.get("active", "none"), "none");
});
