"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { DownloadQueue, DownloadTask } = require("../src/main/download/download");

function makeTask(url = "https://example.com/override") {
  return new DownloadTask({
    url,
    arguments: ["--format", "best", "--output", "~/Downloads/%(title)s.%(ext)s"],
    executor: { start: async () => ({ done: Promise.resolve({}) }), runCustom: async () => ({}) },
  });
}

test("restart with verbose adds --verbose exactly like original", async () => {
  const queue = new DownloadQueue({ intervalMs: 5000 });
  const task = makeTask();
  queue.addDownload(task);
  queue.restartDownloadById(task.id, true);
  assert.ok(task.arguments.includes("--verbose"));
  assert.ok(task.log.some((line) => line.includes("Added --verbose argument")));
  const duplicate = task.pushVerboseArgument();
  assert.equal(duplicate, undefined);
  assert.equal(task.arguments.filter((arg) => arg === "--verbose").length, 1);
  assert.ok(task.log.some((line) => line.includes("Verbose mode is already enabled.")));
  queue.stopManager();
});

test("restartWithOverride replaces --format pair and excludes from metadata args", async () => {
  const queue = new DownloadQueue({ intervalMs: 5000 });
  const task = makeTask();
  queue.addDownload(task);
  queue.restartDownloadWithOverrideById(task.id, "--format", "bestvideo[height<=1080]");
  const formatIndex = task.arguments.indexOf("--format");
  assert.equal(task.arguments[formatIndex + 1], "bestvideo[height<=1080]");
  assert.equal(task.arguments.filter((arg) => arg === "--format").length, 1);
  assert.ok(task.log.some((line) => line.includes("Overriding configured --format")));
  assert.ok(!task.metadataArguments.includes("--format"));
  queue.stopManager();
});

test("restartWithOverride includes --cookies-from-browser in metadata args", async () => {
  const queue = new DownloadQueue({ intervalMs: 5000 });
  const task = makeTask();
  task.metadataArguments = ["--output", "~/Downloads/%(title)s.%(ext)s"];
  queue.addDownload(task);
  queue.restartDownloadWithOverrideById(task.id, "--cookies-from-browser", "chrome");
  const index = task.arguments.indexOf("--cookies-from-browser");
  assert.equal(task.arguments[index + 1], "chrome");
  assert.ok(task.metadataArguments.includes("--cookies-from-browser"));
  assert.ok(task.metadataArguments.includes("chrome"));
  queue.stopManager();
});

test("restartWithOverride ignores unsupported argument", async () => {
  const queue = new DownloadQueue({ intervalMs: 5000 });
  const task = makeTask();
  const before = JSON.stringify(task.arguments);
  queue.addDownload(task);
  queue.restartDownloadWithOverrideById(task.id, "--reject", "x");
  assert.equal(JSON.stringify(task.arguments), before);
  queue.stopManager();
});


test("restart starts immediately without waiting for queue tick", async () => {
  let calls = 0;
  const task = new DownloadTask({
    url: "https://example.com/restart-now",
    arguments: ["--format", "best"],
    executor: { start: async () => { calls += 1; return { done: Promise.resolve({}) }; }, runCustom: async () => ({}) },
  });
  const queue = new DownloadQueue({ intervalMs: 60000 });
  queue.addDownload(task);
  await queue.restartDownloadById(task.id);
  assert.equal(calls, 1);
  assert.equal(task.state, "complete");
  queue.stopManager();
});
