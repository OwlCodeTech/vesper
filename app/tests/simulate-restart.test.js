"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { SimulatedDownload } = require("../src/main/diagnostics/simulator");
const { DownloadQueue } = require("../src/main/download/download");

test("simulated download restart returns promise and completes again", { timeout: 10000 }, async () => {
  const task = new SimulatedDownload({ mode: "single" });
  const queue = new DownloadQueue({ intervalMs: 20, maxConcurrentDownloads: 2 });
  queue.addDownload(task);
  await new Promise((resolve) => {
    const check = setInterval(() => { if (task.state === "complete") { clearInterval(check); resolve(); } }, 20);
  });
  assert.equal(task.state, "complete");
  const restarted = task.restart();
  assert.ok(restarted && typeof restarted.then === "function");
  await new Promise((resolve) => {
    const check = setInterval(() => { if (task.state === "complete") { clearInterval(check); resolve(); } }, 20);
  });
  assert.equal(task.state, "complete");
  assert.equal(task.status.percent_complete, 100);
  queue.stopManager();
});

test("download queue survives non-promise start without crash", { timeout: 10000 }, async () => {
  const queue = new DownloadQueue({ intervalMs: 20 });
  const fakeTask = {
    id: "x", state: "ready",
    start() { this.state = "downloading"; },
    clear() {},
  };
  queue.addDownload(fakeTask);
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(fakeTask.state, "downloading");
  queue.stopManager();
});
