"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { DownloadTask, DownloadQueue } = require("../src/main/download/download");

function fakeExecutor(delay = 10) {
  return {
    started: [],
    start(task) {
      this.started.push(task);
      let resolve;
      let reject;
      const done = new Promise((res, rej) => { resolve = res; reject = rej; });
      task.status.percent_complete = 50;
      setTimeout(() => resolve({ metadata: { title: "Demo", filename: "demo.mp4" }, status: { percent_complete: 100 } }), delay);
      return { done, kill: (signal) => { task.lastSignal = signal; } };
    },
    async runCustom() { return { ok: true }; },
  };
}

test("task transitions through downloading to complete", async () => {
  const executor = fakeExecutor();
  const task = new DownloadTask({ url: "https://example.com/video", arguments: ["--output", "x"], executor });
  await task.start();
  assert.equal(task.state, "complete");
  assert.equal(task.metadata.title, "Demo");
  assert.equal(task.status.percent_complete, 100);
});

test("pause and cancel propagate process signals", async () => {
  const executor = fakeExecutor(1000);
  const task = new DownloadTask({ url: "https://example.com/video", executor });
  task.start();
  await new Promise((resolve) => setTimeout(resolve, 10));
  task.pause();
  assert.equal(task.state, "paused");
  assert.equal(task.lastSignal, "SIGINT");
});

test("queue starts ready tasks and exposes state", async () => {
  const executor = fakeExecutor(5);
  const queue = new DownloadQueue({ intervalMs: 5, maxConcurrentDownloads: 2 });
  const task = new DownloadTask({ url: "https://example.com/a", executor });
  queue.addDownload(task);
  await new Promise((resolve) => setTimeout(resolve, 40));
  queue.stopManager();
  assert.equal(task.state, "complete");
  assert.equal(queue.getState()[0].metadata.title, "Demo");
});


test("queue applies original progress, sleep and completion side effects", async () => {
  const progress = [];
  const notifications = [];
  let startedSleep = 0;
  let stoppedSleep = 0;
  const executor = fakeExecutor(5);
  const queue = new DownloadQueue({
    intervalMs: 5,
    maxConcurrentDownloads: 2,
    primaryWindow: {},
    setProgressBar: (value) => progress.push(value),
    startSleepBlocker: () => { startedSleep += 1; },
    stopSleepBlocker: () => { stoppedSleep += 1; },
    notify: (title, body) => notifications.push({ title, body }),
  });
  const task = new DownloadTask({ url: "https://example.com/side-effects", executor });
  queue.addDownload(task);
  assert.equal(notifications[0].title, "Download Added");
  await new Promise((resolve) => setTimeout(resolve, 50));
  queue.process();
  queue.stopManager();
  assert.equal(startedSleep >= 1, true);
  assert.equal(stoppedSleep >= 1, true);
  assert.ok(progress.length > 0);
  assert.ok(notifications.some((entry) => entry.title === "All downloads complete"));
});

test("max concurrent setter accepts positive values and rejects invalid values", () => {
  const queue = new DownloadQueue({ intervalMs: 60000, maxConcurrentDownloads: 2 });
  queue.setMaxConcurrentDownloads(4);
  assert.equal(queue.maxConcurrentDownloads, 4);
  queue.setMaxConcurrentDownloads(0);
  assert.equal(queue.maxConcurrentDownloads, 4);
  queue.stopManager();
});


test("metadata prefetch runs before download and fills blanks", async () => {
  const order = [];
  const task = new DownloadTask({
    url: "https://example.com/meta",
    executor: { start: async () => { order.push("download"); return { done: Promise.resolve({}) }; }, runCustom: async () => ({}) },
    metadataExecutor: { load: async () => { order.push("metadata"); return { title: "Fetched", thumbnail: "thumb.jpg", filename: "fetched.mp4" }; } },
  });
  await task.start();
  assert.deepEqual(order, ["metadata", "download"]);
  assert.equal(task.metadata.title, "Fetched");
  assert.equal(task.metadata.thumbnail, "thumb.jpg");
  assert.equal(task.state, "complete");
});

test("metadata prefetch failure does not block download", async () => {
  const task = new DownloadTask({
    url: "https://example.com/meta-fail",
    executor: { start: async () => ({ done: Promise.resolve({}) }), runCustom: async () => ({}) },
    metadataExecutor: { load: async () => { throw new Error("metadata unavailable"); } },
  });
  await task.start();
  assert.equal(task.state, "complete");
  assert.equal(task.metadata.title, "Unknown");
  assert.ok(task.log.some((line) => line.includes("Failed to load metadata")));
});

test("queue resume only accepts paused tasks and emits a change", () => {
  const queue = new DownloadQueue({ intervalMs: 100000 });
  const executor = { start: async () => ({ done: new Promise(() => {}), kill() {} }) };
  const task = new DownloadTask({ url: "https://example.com/video", executor });
  queue.addDownload(task);
  let changes = 0;
  task.on("change", () => { changes += 1; });
  assert.equal(queue.resumeDownloadById(task.id), false);
  task.state = "paused";
  assert.equal(queue.resumeDownloadById(task.id), true);
  assert.equal(task.state, "ready");
  assert.ok(changes > 0);
});
