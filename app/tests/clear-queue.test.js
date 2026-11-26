"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { DownloadQueue, DownloadTask } = require("../src/main/download/download");

function makeQueue() {
  return new DownloadQueue({ intervalMs: 60000, maxConcurrentDownloads: 4 });
}

function addTasks(queue, specs) {
  const tasks = specs.map(([state, url]) => {
    const task = new DownloadTask({ url, executor: { start: async () => ({ done: Promise.resolve({}) }) } });
    task.state = state;
    queue.addDownload(task);
    return task;
  });
  return tasks;
}

test("clearAllFromQueue('all') marks every task is_cleared", () => {
  const queue = makeQueue();
  const tasks = addTasks(queue, [["complete", "https://a"], ["error", "https://b"], ["downloading", "https://c"]]);
  queue.clearAllFromQueue("all");
  assert.ok(tasks.every((task) => task.metadata.is_cleared === true));
  assert.equal(queue.downloadQueue.length, 3);
});

test("clearAllFromQueue filters by state like original", () => {
  const queue = makeQueue();
  const [complete, error, downloading] = addTasks(queue, [["complete", "https://a"], ["error", "https://b"], ["downloading", "https://c"]]);
  queue.clearAllFromQueue("complete");
  assert.equal(complete.metadata.is_cleared, true);
  assert.equal(error.metadata.is_cleared === true || downloading.metadata.is_cleared === true, false);
  queue.clearAllFromQueue("error");
  assert.equal(error.metadata.is_cleared, true);
  assert.equal(downloading.metadata.is_cleared, false);
  queue.stopManager();
});

test("auto clear on complete marks only completed tasks", async () => {
  const queue = makeQueue();
  const [complete, ready] = addTasks(queue, [["complete", "https://a"], ["ready", "https://b"]]);
  queue.clearFromQueueOnComplete = true;
  queue.process();
  assert.equal(complete.metadata.is_cleared, true);
  assert.equal(ready.metadata.is_cleared, false);
  queue.stopManager();
});

test("DownloadTask verbose dedup matches original text", () => {
  const task = new DownloadTask({ url: "https://x", executor: { start: async () => ({ done: Promise.resolve({}) }) } });
  task.pushVerboseArgument();
  assert.equal(task.arguments.filter((a) => a === "--verbose").length, 1);
  task.pushVerboseArgument();
  assert.equal(task.arguments.filter((a) => a === "--verbose").length, 1);
  assert.ok(task.log.some((line) => line.includes("Verbose mode is already enabled.")));
});


test("removeFromQueueById marks cleared instead of deleting", () => {
  const queue = makeQueue();
  const [task] = addTasks(queue, [["complete", "https://clear"] ]);
  queue.removeFromQueueById(task.id);
  assert.equal(task.metadata.is_cleared, true);
  assert.equal(queue.downloadQueue.length, 1);
  queue.stopManager();
});
