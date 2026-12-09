// Unit tests for src/results/explore.ts (bundled to out/unit/explore.cjs by `npm run test:unit`).
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";

const x = createRequire(import.meta.url)("../../out/unit/explore.cjs");

const price = {
  name: "price",
  columns: ["X", "Y", "P"],
  types: ["STRING", "STRING", "INT"],
  rows: [["LON", "ROM", 210], ["LON", "PAR", 120], ["AMS", "BER", 70], ["LON", "ATH", null]],
};

test("sort: numbers numerically, text naturally, empty values last, ties keep their order", () => {
  const all = [0, 1, 2, 3];
  assert.deepEqual(x.sortRows(price.rows, all, 2, false), [2, 1, 0, 3]);
  assert.deepEqual(x.sortRows(price.rows, all, 2, true), [0, 1, 2, 3]);
  assert.deepEqual(x.sortRows(price.rows, all, 0, false), [2, 0, 1, 3]);
  assert.deepEqual(x.sortRows([["a10"], ["a9"]], [0, 1], 0, false), [1, 0]);
});

test("filter: any cell, case-insensitive", () => {
  assert.deepEqual(x.filterRows(price.rows, "lon"), [0, 1, 3]);
  assert.deepEqual(x.filterRows(price.rows, "  "), [0, 1, 2, 3]);
  assert.deepEqual(x.filterRows(price.rows, "12"), [1]);
});

test("column stats", () => {
  assert.deepEqual(x.columnStats(price, 2), { distinct: 3, empty: 1, min: 70, max: 210 });
  assert.deepEqual(x.columnStats(price, 0), { distinct: 2, empty: 0 });
});

test("chart: numeric columns are values, bars largest first, labelled with the other columns", () => {
  assert.deepEqual(x.chartColumns(price), { values: [2], labels: [0, 1] });
  assert.equal(x.chartColumns({ name: "r", columns: ["X"], types: ["STRING"], rows: [["a"]] }), undefined);
  const { bars, hidden } = x.bars(price, 2, [0, 1, 2, 3], 2);
  assert.deepEqual(bars, [
    { label: "LON · ROM", value: 210, row: 0 },
    { label: "LON · PAR", value: 120, row: 1 },
  ]);
  assert.equal(hidden, 1);
  assert.deepEqual(x.ticks(210), [0, 100, 200, 300]);
  assert.deepEqual(x.ticks(9000), [0, 2500, 5000, 7500, 10000]);
});

test("graph: the first two columns are nodes, the rest labels the edge; the layout stays in the box", () => {
  assert.ok(x.isGraph(price));
  assert.ok(!x.isGraph({ name: "f", columns: ["A", "B"], types: ["DOUBLE", "STRING"], rows: [[1.5, "a"]] }));
  const g = x.graphData(price, [0, 1, 2]);
  assert.deepEqual(g.nodes, ["LON", "ROM", "PAR", "AMS", "BER"]);
  assert.deepEqual(g.edges[0], { source: 0, target: 1, label: "210", row: 0, twoWay: false });
  const pos = x.layout(g, 600, 300);
  assert.equal(pos.length, 5);
  assert.ok(pos.every((p) => p.x >= 30 && p.x <= 530 && p.y >= 20 && p.y <= 280), "room for labels on the right");
  assert.deepEqual(x.layout(g, 600, 300), pos, "deterministic");
});

test("graph: opposite edges with the same label are one two-way edge", () => {
  const rail = { name: "link", columns: ["X", "Y", "H"], types: ["STRING", "STRING", "DOUBLE"], rows: [["A", "B", 2], ["B", "A", 2], ["B", "C", 1], ["C", "B", 3]] };
  const g = x.graphData(rail, [0, 1, 2, 3]);
  assert.deepEqual(g.edges.map((e) => [g.nodes[e.source], g.nodes[e.target], e.label, e.twoWay]), [
    ["A", "B", "2", true],
    ["B", "C", "1", false],
    ["C", "B", "3", false],
  ]);
});

test("displayNumber: float noise rounded away, a DOUBLE keeps .0", () => {
  assert.equal(x.displayNumber(13.600000000000001), "13.6");
  assert.equal(x.displayNumber(7, "DOUBLE"), "7.0");
  assert.equal(x.displayNumber(7, "INT"), "7");
  assert.equal(x.displayNumber(0.1 + 0.2), "0.3");
});

test("columnDecimals: the same decimals on every row, compact, at most 4", () => {
  assert.equal(x.columnDecimals([9.8, 7, 13.600000000000001], "DOUBLE"), 1);
  assert.equal(x.columnDecimals([0.0454657499165, 0.060449909783], "DOUBLE"), 4);
  assert.equal(x.columnDecimals([1234.5678, 2.5]), 2);
  assert.equal(x.columnDecimals([3, 4], "INT"), undefined);
});
