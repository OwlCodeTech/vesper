"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("events");
const { DownloadTask } = require("../src/main/download/download");

function fakeExecutor() {
  return { start: async () => ({ done: Promise.resolve({ metadata: {}, status: {} }) }), runCustom: async () => ({}) };
}

function makeTask(onComplete) {
  return new DownloadTask({
    url: "https://example.com/v?t=" + Math.random(),
    arguments: [],
    configuration: "default-configuration",
    executor: fakeExecutor(),
    onComplete,
  });
}

test("onComplete hook is invoked before complete event", async () => {
  const order = [];
  const task = makeTask(async () => { order.push("onComplete"); });
  task.on("complete", () => order.push("complete"));
  await task.start();
  assert.deepEqual(order, ["onComplete", "complete"]);
});

test("onComplete failure is logged and does not break completion", async () => {
  const task = makeTask(async () => { throw new Error("persist boom"); });
  await task.start();
  assert.equal(task.state, "complete");
  assert.ok(task.log.some((l) => l.includes("[Library] Failed to persist library item: persist boom")));
});

test("no onComplete hook means unchanged behaviour", async () => {
  const task = makeTask(null);
  await task.start();
  assert.equal(task.state, "complete");
});
