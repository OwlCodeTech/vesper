"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("events");
const {
  YtDlpExecutor, DownloadError, FFmpegError, AccessError, NoCookiesError, FilePermissionError, FormatUnavailableError,
} = require("../src/main/download/ytdlp");

function fakeChild(lines, code = 1) {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = () => {};
  setTimeout(() => {
    for (const line of lines) child.stderr.emit("data", Buffer.from("ERROR: " + line + "\n"));
    child.emit("close", code, null);
  }, 5);
  return child;
}

function task() {
  return {
    arguments: [], url: "https://example.com/v", state: "downloading",
    metadata: { id: "1", title: "", thumbnail: "", filename: "" },
    status: { percent_complete: 0, speed: "~", eta: "~", total: "~", download_count: 0 },
    appendLog() {},
  };
}

async function classify(message) {
  const exec = new YtDlpExecutor({ spawn: () => fakeChild([message]) });
  try { await exec.start(task()).done; return null; } catch (e) { return e; }
}

test("classifies ffmpeg errors", async () => {
  const e = await classify("ffmpeg not found");
  assert.ok(e instanceof FFmpegError, e && e.constructor.name);
});

test("classifies nonetype lower as potential ffmpeg error", async () => {
  const e = await classify("'nonetype' object has no attribute 'lower'");
  assert.ok(e instanceof FFmpegError, e && e.constructor.name);
  assert.match(e.message, /\(potential\)/);
});

test("classifies 401/403 as access errors", async () => {
  assert.ok((await classify("HTTP Error 403")) instanceof AccessError);
  assert.ok((await classify("HTTP Error 401")) instanceof AccessError);
});

test("classifies cookie errors from --cookies", async () => {
  assert.ok((await classify("use --cookies-from-browser")) instanceof NoCookiesError);
});

test("classifies permission errors", async () => {
  assert.ok((await classify("Operation not permitted")) instanceof FilePermissionError);
  assert.ok((await classify("permission denied")) instanceof FilePermissionError);
});

test("classifies format unavailable", async () => {
  assert.ok((await classify("Requested format is not available")) instanceof FormatUnavailableError);
});

test("falls back to generic DownloadError", async () => {
  const e = await classify("something unexpected broke");
  assert.ok(e instanceof DownloadError);
  assert.equal(e.type, "unknown_error");
});

test("http error 416 does not set activeError during line parsing", async () => {
  const exec = new YtDlpExecutor({ spawn: () => fakeChild([], 0) });
  const t = task();
  exec.parseLine(t, "ERROR: HTTP Error 416");
  assert.equal(t.activeError, undefined);
});

test("cookie substring without --cookies stays generic", async () => {
  const e = await classify("this message mentions cookies but not the flag");
  assert.ok(e instanceof DownloadError);
  assert.ok(!(e instanceof NoCookiesError));
});
