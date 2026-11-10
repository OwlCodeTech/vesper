"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { filterDownloads } = require("../src/renderer/download-filter");

const items = [
  { state: "complete", metadata: { id: "1", title: "Alpha Video", filename: "alpha.mp4", url: "https://example.com/a" } },
  { state: "interrupted", metadata: { id: "2", title: "Beta Audio", filename: "beta.mp3", url: "https://example.com/b" } },
  { state: "complete", metadata: { id: "3", title: "Hidden", is_cleared: true } },
];

test("download filter supports states and text search", () => {
  assert.equal(filterDownloads(items, { filter: "interrupted" }).length, 1);
  assert.equal(filterDownloads(items, { filter: "all", search: "beta" }).length, 1);
  assert.equal(filterDownloads(items, { filter: "all", search: "example.com/a" }).length, 1);
  assert.equal(filterDownloads(items, { filter: "all", search: "missing" }).length, 0);
});

test("cleared download records are always hidden", () => {
  assert.equal(filterDownloads(items).some((item) => item.metadata.id === "3"), false);
});
