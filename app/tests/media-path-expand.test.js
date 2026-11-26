"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { collectMediaFiles, isMediaFile } = require("../src/main/library/media-path-expand");

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "vesper-media-scan-"));
  fs.mkdirSync(path.join(root, "nested", "deeper"), { recursive: true });
  fs.mkdirSync(path.join(root, ".hidden"), { recursive: true });
  fs.writeFileSync(path.join(root, "a.mp4"), "a");
  fs.writeFileSync(path.join(root, "b.MP3"), "b");
  fs.writeFileSync(path.join(root, "notes.txt"), "x");
  fs.writeFileSync(path.join(root, "nested", "c.mkv"), "c");
  fs.writeFileSync(path.join(root, "nested", "deeper", "d.png"), "d");
  fs.writeFileSync(path.join(root, ".hidden", "e.mp4"), "e");
  return root;
}

test("media extensions are matched case-insensitively", () => {
  assert.equal(isMediaFile("a.MP4"), true);
  assert.equal(isMediaFile("cover.PNG"), true);
  assert.equal(isMediaFile("notes.txt"), false);
});

test("folders are scanned recursively with hidden and unsupported files skipped", () => {
  const root = fixture();
  const files = collectMediaFiles([root]);
  assert.equal(files.length, 4);
  assert.ok(files.some((file) => file.endsWith("nested" + path.sep + "deeper" + path.sep + "d.png")));
  assert.ok(!files.some((file) => file.includes(".hidden")));
  fs.rmSync(root, { recursive: true, force: true });
});

test("scan accepts explicit files and honors the limit", () => {
  const root = fixture();
  const explicit = collectMediaFiles([path.join(root, "a.mp4"), path.join(root, "notes.txt")]);
  assert.deepEqual(explicit, [path.join(root, "a.mp4")]);
  assert.equal(collectMediaFiles([root], { maxFiles: 2 }).length, 2);
  fs.rmSync(root, { recursive: true, force: true });
});
