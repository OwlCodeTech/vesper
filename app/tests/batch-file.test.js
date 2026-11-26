"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("events");
const { YtDlpExecutor } = require("../src/main/download/ytdlp");

test("file:// url becomes --batch-file and is not passed as positional url", () => {
  let captured = null;
  const exec = new YtDlpExecutor({ spawn: (bin, args) => { captured = args; const c = new EventEmitter(); c.stdout = new EventEmitter(); c.stderr = new EventEmitter(); c.kill = () => {}; setTimeout(() => c.emit("close", 0, null), 5); return c; } });
  const task = { url: "file://C:/tmp/list.txt", arguments: ["--output", "x"], state: "downloading", metadata: { id: "1" }, status: { percent_complete: 0, speed: "~", eta: "~", total: "~" }, appendLog() {} };
  exec.start(task);
  assert.ok(captured.includes("--batch-file"), JSON.stringify(captured));
  assert.equal(captured[captured.indexOf("--batch-file") + 1], "C:/tmp/list.txt");
  assert.ok(!captured.some((a) => a === task.url), "file:// url must not be positional");
});

test("does not duplicate --batch-file when already present", () => {
  let captured = null;
  const exec = new YtDlpExecutor({ spawn: (bin, args) => { captured = args; const c = new EventEmitter(); c.stdout = new EventEmitter(); c.stderr = new EventEmitter(); c.kill = () => {}; setTimeout(() => c.emit("close", 0, null), 5); return c; } });
  const task = { url: "file://C:/tmp/list.txt", arguments: ["--batch-file", "C:/tmp/list.txt"], state: "downloading", metadata: { id: "1" }, status: { percent_complete: 0, speed: "~", eta: "~", total: "~" }, appendLog() {} };
  exec.start(task);
  assert.equal(captured.filter((a) => a === "--batch-file").length, 1);
});

test("normal http url keeps positional url", () => {
  let captured = null;
  const exec = new YtDlpExecutor({ spawn: (bin, args) => { captured = args; const c = new EventEmitter(); c.stdout = new EventEmitter(); c.stderr = new EventEmitter(); c.kill = () => {}; setTimeout(() => c.emit("close", 0, null), 5); return c; } });
  const task = { url: "https://example.com/v", arguments: [], state: "downloading", metadata: { id: "1" }, status: { percent_complete: 0, speed: "~", eta: "~", total: "~" }, appendLog() {} };
  exec.start(task);
  assert.ok(captured.includes("https://example.com/v"));
  assert.ok(!captured.includes("--batch-file"));
});
