"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { DownloadTask, DownloadQueue } = require("../src/main/download/download");
const { DownloadHistoryStore, recordFromTask } = require("../src/main/download/download-history");

function tempFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-history-"));
  return { dir, file: path.join(dir, "download-history.json") };
}

function makeTask(url = "https://example.com/video", state = "ready") {
  const task = new DownloadTask({ url, executor: { start: async () => ({ done: Promise.resolve({}) }) } });
  task.metadata = { ...task.metadata, title: "History Item", filename: "/tmp/video.mp4", thumbnail: "https://example.com/t.jpg" };
  task.status = { ...task.status, percent_complete: state === "complete" ? 100 : 20 };
  task.state = state;
  task.appendLog(state === "complete" ? "Download complete" : "Working");
  return task;
}

test("history records capture task state and persist across reload", () => {
  const { dir, file } = tempFile();
  const store = new DownloadHistoryStore(file, { limit: 2 });
  const task = makeTask("https://example.com/a", "complete");
  store.upsert(recordFromTask(task));
  store.upsert(recordFromTask(makeTask("https://example.com/b", "error")));
  store.upsert(recordFromTask(makeTask("https://example.com/c", "canceled")));
  assert.equal(store.list().length, 2);
  const reloaded = new DownloadHistoryStore(file, { limit: 2 });
  assert.equal(reloaded.list().length, 2);
  assert.ok(reloaded.list().some((item) => item.url === "https://example.com/c"));
  fs.rmSync(dir, { recursive: true, force: true });
});

test("corrupt history falls back safely and saves atomically", () => {
  const { dir, file } = tempFile();
  fs.writeFileSync(file, "{broken");
  const store = new DownloadHistoryStore(file);
  assert.deepEqual(store.list(), []);
  store.upsert(recordFromTask(makeTask("https://example.com/recovered", "complete")));
  const reloaded = new DownloadHistoryStore(file);
  assert.equal(reloaded.list().length, 1);
  assert.equal(reloaded.list()[0].url, "https://example.com/recovered");
  const leftovers = fs.readdirSync(dir).filter((name) => name.includes(".tmp-"));
  assert.deepEqual(leftovers, []);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("history maps active states to interrupted and supports remove and clear", () => {
  const { dir, file } = tempFile();
  const store = new DownloadHistoryStore(file);
  store.upsert(recordFromTask(makeTask("https://example.com/a", "downloading")));
  store.upsert(recordFromTask(makeTask("https://example.com/b", "complete")));
  const states = store.toStates();
  assert.equal(states.find((item) => item.url === "https://example.com/a").state, "interrupted");
  assert.equal(states.find((item) => item.url === "https://example.com/b").state, "complete");
  assert.equal(store.remove("missing"), false);
  assert.equal(store.clear("complete"), 1);
  assert.equal(store.list().length, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("queue exposes persisted history and clears its records", () => {
  const { dir, file } = tempFile();
  const store = new DownloadHistoryStore(file);
  const queue = new DownloadQueue({ historyStore: store, intervalMs: 100000 });
  const task = makeTask("https://example.com/restored", "complete");
  queue.addDownload(task);
  store.upsert(recordFromTask(task));
  queue.stopManager();
  const restarted = new DownloadQueue({ historyStore: store, intervalMs: 100000 });
  const states = restarted.getState();
  assert.equal(states.length, 1);
  assert.equal(states[0].history, true);
  assert.equal(states[0].state, "complete");
  restarted.removeFromQueueById(task.id);
  assert.equal(restarted.getState().length, 0);
  restarted.stopManager();
  fs.rmSync(dir, { recursive: true, force: true });
});

test("markInterrupted records active tasks for the next launch", () => {
  const { dir, file } = tempFile();
  const store = new DownloadHistoryStore(file);
  const queue = new DownloadQueue({ historyStore: store, intervalMs: 100000 });
  const task = makeTask("https://example.com/active", "downloading");
  queue.addDownload(task);
  queue.markInterrupted();
  assert.equal(store.find(task.id).state, "interrupted");
  queue.stopManager();
  fs.rmSync(dir, { recursive: true, force: true });
});
