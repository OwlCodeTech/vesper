"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("events");
const { YtDlpExecutor } = require("../src/main/download/ytdlp");

function fakeChild(lines, code = 0) {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = () => {};
  setTimeout(() => {
    for (const line of lines) child.stdout.emit("data", Buffer.from(line + "\n"));
    child.emit("close", code, null);
  }, 5);
  return child;
}

function task() {
  return {
    arguments: [], url: "https://example.com/v", state: "downloading",
    metadata: { id: "1", title: "", thumbnail: "", filename: "" },
    status: { percent_complete: 0, speed: "~", eta: "~", total: "~", download_count: 0, current_download: 1, total_downloads: 1 },
    appendLog() {},
  };
}

test("item-of line updates current/total downloads", async () => {
  const exec = new YtDlpExecutor({ spawn: () => fakeChild(["[download] Downloading item 2 of 5"]) });
  const t = task();
  await exec.start(t).done;
  assert.equal(t.status.current_download, 2);
  assert.equal(t.status.total_downloads, 5);
});

test("switching item resets progress fields like original", async () => {
  const exec = new YtDlpExecutor({ spawn: () => fakeChild([
    "[stacher]  80.0%, 1MiB/s, 00:02, 10MiB, downloading, 00:05, a.mp4]",
    "[download] Downloading item 2 of 3",
  ]) });
  const t = task();
  await exec.start(t).done;
  assert.equal(t.status.current_download, 2);
  assert.equal(t.status.total_downloads, 3);
  assert.equal(t.status.percent_complete, 0, "progress must reset when item changes");
  assert.equal(t.status.speed, "~");
  assert.equal(t.status.filename, "");
});

test("same item number does not reset progress", async () => {
  const exec = new YtDlpExecutor({ spawn: () => fakeChild([
    "[download] Downloading item 1 of 3",
    "[stacher]  55.0%, 1MiB/s, 00:02, 10MiB, downloading, 00:05, a.mp4]",
    "[download] Downloading item 1 of 3",
  ]) });
  const t = task();
  await exec.start(t).done;
  assert.equal(t.status.percent_complete, 55);
  assert.equal(t.status.filename, "a.mp4");
});
