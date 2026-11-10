"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { computeBulkDiff, normalizeList } = require("../src/renderer/bulk-diff");

const items = [
  { hash: "a", title: "A", tags: ["old"], categories: [] },
  { hash: "b", title: "B", tags: [], categories: ["cat"] },
];

test("append mode shows added values and keeps existing ones", () => {
  const diff = computeBulkDiff(items, { tags: ["new", "old"], categories: ["x"], mode: "append" });
  assert.equal(diff.changedCount, 2);
  assert.deepEqual(diff.rows[0].nextTags, ["old", "new"]);
  assert.deepEqual(diff.rows[0].addedTags, ["new"]);
  assert.deepEqual(diff.rows[1].removedCategories, []);
});

test("replace mode reports removed values", () => {
  const diff = computeBulkDiff(items, { tags: ["only"], categories: [], mode: "replace" });
  assert.deepEqual(diff.rows[0].removedTags, ["old"]);
  assert.deepEqual(diff.rows[1].removedCategories, ["cat"]);
});

test("unchanged rows are counted separately", () => {
  const diff = computeBulkDiff(items, { tags: ["old"], categories: [], mode: "append" });
  assert.equal(diff.rows[0].changed, false);
  assert.equal(diff.unchangedCount, 1);
  assert.deepEqual(normalizeList([" a ", "a", ""]), ["a"]);
});

test("selection count reflects rows that would actually be applied", () => {
  const diff = computeBulkDiff(items, { tags: ["old", "new"], categories: [], mode: "append" });
  const selection = new Map([["a", true], ["b", false]]);
  const checked = diff.rows.filter((row) => row.changed && selection.get(row.hash) !== false).length;
  assert.equal(checked, 1);
  assert.equal(diff.changedCount, 2);
});
