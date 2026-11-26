"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { isValidUrl, ClipboardUrlWatcher, JsonCache, renameMediaFile } = require("../src/main/platform/system");

test("clipboard watcher accepts only URLs", async () => {
  let clipboard = "not a url";
  const seen = [];
  const watcher = new ClipboardUrlWatcher({ readText: () => clipboard, clear: () => (clipboard = ""), intervalMs: 5, onUrl: (value) => seen.push(value) });
  watcher.start();
  await new Promise((resolve) => setTimeout(resolve, 12));
  clipboard = "https://example.com/video";
  await new Promise((resolve) => setTimeout(resolve, 20));
  watcher.stop();
  assert.deepEqual(seen, ["https://example.com/video"]);
  assert.equal(watcher.isRunning(), false);
});

test("window cache persists values", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-cache-"));
  const file = path.join(dir, "window-cache.json");
  const cache = new JsonCache(file);
  cache.set("width", 1024);
  const loaded = new JsonCache(file);
  assert.equal(loaded.get("width"), 1024);
  assert.equal(loaded.get("missing", 7), 7);
});

test("rename preserves original extension when omitted", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-file-"));
  const source = path.join(dir, "old.mp4");
  fs.writeFileSync(source, "x");
  const target = renameMediaFile(source, "new name");
  assert.equal(path.basename(target), "new name.mp4");
  assert.ok(fs.existsSync(target));
  assert.equal(isValidUrl("https://example.com"), true);
  assert.equal(isValidUrl("nope"), false);
});
