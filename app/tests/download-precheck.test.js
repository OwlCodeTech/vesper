"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { normalizeDownloadUrl, alreadyInLibrary, partitionNewTargets } = require("../src/renderer/download-precheck");

test("download URLs are normalized for duplicate detection", () => {
  assert.equal(normalizeDownloadUrl("https://example.com/v#t=3"), "https://example.com/v");
  assert.equal(normalizeDownloadUrl("https://example.com/v?x=1#y"), "https://example.com/v?x=1");
  assert.equal(normalizeDownloadUrl("ftp://example.com/v"), "");
  assert.equal(normalizeDownloadUrl("not a url"), "");
});

test("existing library URLs are skipped before queueing", () => {
  const existing = ["https://example.com/a", "https://example.com/b#frag"];
  assert.equal(alreadyInLibrary("https://example.com/a#t=1", existing), true);
  assert.equal(alreadyInLibrary("https://example.com/c", existing), false);
  const partition = partitionNewTargets(["https://example.com/a", "https://example.com/c", "https://example.com/b"], existing);
  assert.deepEqual(partition.fresh, ["https://example.com/c"]);
  assert.equal(partition.skipped.length, 2);
});
