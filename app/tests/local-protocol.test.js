"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { pathToFileURL } = require("url");
const { localUrlToPath, parseRange, contentType, createLocalFileResponse } = require("../src/main/local-protocol");

test("range parsing handles bounded and invalid ranges", () => {
  assert.deepEqual(parseRange("bytes=10-19", 100), { start: 10, end: 19, length: 10, invalid: false });
  assert.deepEqual(parseRange("bytes=90-", 100), { start: 90, end: 99, length: 10, invalid: false });
  assert.equal(parseRange("bytes=200-300", 100).invalid, true);
  assert.equal(contentType("x.mkv"), "video/x-matroska");
});

test("local protocol serves HEAD and range GET", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-local-"));
  const file = path.join(dir, "video.mp4");
  fs.writeFileSync(file, Buffer.from("0123456789"));
  const url = "local://" + file.split(path.sep).join("/");
  const head = createLocalFileResponse(url, { method: "HEAD" });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get("Content-Length"), "10");
  const range = createLocalFileResponse(url, new Request("http://x", { headers: { Range: "bytes=2-5" } }));
  assert.equal(range.status, 206);
  assert.equal(range.headers.get("Content-Range"), "bytes 2-5/10");
  assert.equal(await range.text(), "2345");
});

test("local protocol resolves Electron-normalized windows drive URLs", () => {
  if (process.platform !== "win32") return;
  assert.equal(localUrlToPath("local://f/Codex/stacher_reverse/test-media/sample-5s.mp4"), "F:" + String.fromCharCode(92) + "Codex" + String.fromCharCode(92) + "stacher_reverse" + String.fromCharCode(92) + "test-media" + String.fromCharCode(92) + "sample-5s.mp4");
  assert.equal(localUrlToPath("local://F:/Codex/stacher_reverse/test-media/sample-5s.mp4"), "F:" + String.fromCharCode(92) + "Codex" + String.fromCharCode(92) + "stacher_reverse" + String.fromCharCode(92) + "test-media" + String.fromCharCode(92) + "sample-5s.mp4");
});
