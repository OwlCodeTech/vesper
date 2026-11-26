"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { parseLibraryQuery, buildSafeFtsQuery } = require("../src/main/library/library-query");

test("library query supports structured filters and text tokens", () => {
  const parsed = parseLibraryQuery("from:Some_Uploader tag:music category:live bookmark:intro subtitle:hello Demo video");
  assert.equal(parsed.params[0], "Some Uploader");
  assert.deepEqual(parsed.tags, ["music"]);
  assert.deepEqual(parsed.categories, ["live"]);
  assert.deepEqual(parsed.bookmarks, ["intro"]);
  assert.deepEqual(parsed.subtitles, ["hello"]);
  assert.deepEqual(parsed.tokens, ["demo", "video"]);
  assert.equal(buildSafeFtsQuery("Demo video"), "demo* video*");
  assert.equal(buildSafeFtsQuery("alpha and beta", true), "alpha* OR beta*");
});

test("has filters parse and classify library attributes", () => {
  const parsed = parseLibraryQuery("has:subtitles demo");
  assert.equal(parsed.has, "subtitles");
  assert.deepEqual(parsed.tokens, ["demo"]);
});

test("duration and playlist filters parse with bounded values", () => {
  const parsed = parseLibraryQuery("duration:>60 playlist:parent-hash");
  assert.deepEqual(parsed.params, ["parent-hash", 60]);
  const bounded = parseLibraryQuery("duration:10-90");
  assert.deepEqual(bounded.params, [10, 90]);
});
