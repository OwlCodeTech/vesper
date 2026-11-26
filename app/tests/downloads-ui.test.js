"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { YtDlpExecutor } = require("../src/main/download/ytdlp");

test("YtDlpExecutor sets status.phase across parsing, downloading, and merging lines", () => {
  const executor = new YtDlpExecutor();
  const phases = [];
  const task = {
    url: "https://example.com/watch?v=1",
    metadata: {},
    status: { percent_complete: 0 },
    playlistItems: [],
    appendLog() {},
    emit() {},
    emitProgress() { phases.push(this.status.phase); },
  };
  executor.parseLine(task, "[youtube] Extracting URL: https://example.com/watch?v=1");
  assert.equal(task.status.phase, "parsing");
  executor.parseLine(task, "[download]  42.5% of 10.00MiB at 2.00MiB/s ETA 00:03");
  assert.equal(task.status.phase, "downloading");
  executor.parseLine(task, "[Merger] Merging formats into \"video.mp4\"");
  assert.equal(task.status.phase, "merging");
  assert.deepEqual(phases.filter((p, i, arr) => i === 0 || p !== arr[i - 1]), ["parsing", "downloading", "merging"]);
});

test("downloads page resolves all 7 task states and extracts site hosts cleanly", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "pages", "downloads.js"), "utf8");
  const sandbox = { window: { VesperPages: {} }, document: {}, CSS: { escape: (x) => x }, URL };
  vm.runInNewContext(src, sandbox);
  const { resolveDisplayState, extractSiteHost, DISPLAY_STATE_LABELS } = sandbox.window.VesperDownloadHelpers;

  assert.equal(resolveDisplayState({ state: "ready" }), "ready");
  assert.equal(resolveDisplayState({ state: "preprocessing" }), "parsing");
  assert.equal(resolveDisplayState({ state: "downloading", status: { phase: "parsing", percent_complete: 0 } }), "parsing");
  assert.equal(resolveDisplayState({ state: "downloading", status: { phase: "downloading", percent_complete: 35 } }), "downloading");
  assert.equal(resolveDisplayState({ state: "downloading", status: { phase: "merging", percent_complete: 100 } }), "merging");
  assert.equal(resolveDisplayState({ state: "paused" }), "paused");
  assert.equal(resolveDisplayState({ state: "complete" }), "complete");
  assert.equal(resolveDisplayState({ state: "error" }), "error");
  assert.equal(resolveDisplayState({ state: "failed" }), "error");

  for (const key of ["ready", "parsing", "downloading", "merging", "paused", "complete", "error"]) {
    assert.ok(DISPLAY_STATE_LABELS[key], "missing Chinese label for state " + key);
  }
  assert.equal(extractSiteHost("https://www.bilibili.com/video/BV1xx"), "bilibili.com");
  assert.equal(extractSiteHost("not-a-url"), "");
});

test("downloads page wires compact row thumb, drag-drop, paste, and Delete removal", () => {
  const pages = path.join(__dirname, "..", "src", "renderer", "pages");
  const src = fs.readFileSync(path.join(pages, "downloads.js"), "utf8");
  const list = fs.readFileSync(path.join(pages, "downloads-list.js"), "utf8");
  assert.ok(list.includes("dl-thumb"));
  assert.ok(list.includes("buildDownloadMoreMenu"));
  assert.ok(src.includes('addEventListener("drop"'));
  assert.ok(src.includes('addEventListener("paste"'));
  assert.ok(src.includes('event.key !== "Delete"'));
});
