"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { SubscriptionStore } = require("../src/main/subscriptions/subscriptions");
const { SubscriptionRunner } = require("../src/main/subscriptions/subscription-runner");

function makeRunner(options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-sub-run-"));
  const store = new SubscriptionStore(dir, { intervalMs: 100000 });
  const queued = [];
  const runner = new SubscriptionRunner({
    subscriptions: store,
    config: { load: async () => ({ general: {} }) },
    buildArgs: () => ({ args: ["--format", "best"], metadata_args: [], prescript: [], postscript: [] }),
    queue: { addDownload: (task) => { queued.push(task); return task; } },
    executor: {},
    metadataExecutor: {},
  });
  return { store, runner, queued };
}

test("due subscription creates a queued download and updates lastDownload", async () => {
  const { store, runner, queued } = makeRunner();
  store.add({ id: "s1", url: "https://example.com/a", name: "A", configuration: "default-configuration", interval: 1, intervalUnit: "days", lastDownload: 0, isPaused: false });
  const before = store.all()[0].lastDownload;
  const results = await runner.runDue(store.due());
  assert.equal(results.length, 1);
  assert.equal(results[0].ok, true);
  assert.equal(queued.length, 1);
  assert.equal(queued[0].url, "https://example.com/a");
  assert.equal(queued[0].subscriptionId, "s1");
  const after = store.all()[0].lastDownload;
  assert.ok(after > Number(before || 0));
});

test("configuration failures are reported without queuing", async () => {
  const { store, runner, queued } = makeRunner();
  runner.config.load = async () => null;
  store.add({ id: "s2", url: "https://example.com/b", name: "B", configuration: "missing", interval: 1, intervalUnit: "days", lastDownload: 0, isPaused: false });
  const errors = [];
  runner.onError = (error) => errors.push(error.message);
  const results = await runner.runDue(store.due());
  assert.equal(results[0].ok, false);
  assert.equal(queued.length, 0);
  assert.equal(store.all()[0].state, "due");
  assert.equal(errors.length, 1);
});

test("paused subscriptions are never queued, even via run-now", async () => {
  const { store, runner, queued } = makeRunner();
  store.add({ id: "paused", url: "https://example.com/p", name: "P", interval: 1, intervalUnit: "days", lastDownload: 0, isPaused: true });
  const results = await runner.runDue([store.all()[0]]);
  assert.equal(results[0].skipped, true);
  assert.equal(queued.length, 0);
});

test("subscription output is redirected to its archive directory", async () => {
  const { store, runner, queued } = makeRunner();
  store.add({ id: "arch", url: "https://example.com/a", name: "A", interval: 1, intervalUnit: "days", lastDownload: 0, isPaused: false });
  const item = store.all()[0];
  runner.buildArgs = () => ({ args: ["--output", "~/Downloads/%(title)s.%(ext)s", "--format", "best"], metadata_args: [], prescript: [], postscript: [] });
  await runner.runDue([item]);
  const args = queued[0].arguments;
  const index = args.lastIndexOf("--output");
  assert.ok(args[index + 1].startsWith(item.archive));
  assert.ok(args[index + 1].endsWith("%(title)s.%(ext)s"));
});

test("subscription records a completed run with imported item count", async () => {
  const { store, runner, queued } = makeRunner();
  store.add({ id: "done", url: "https://example.com/done", name: "Done", interval: 1, intervalUnit: "days", lastDownload: 0, isPaused: false });
  await runner.runDue([store.all()[0]]);
  const task = queued[0];
  assert.equal(store.all()[0].lastRun.state, "queued");
  task.state = "complete";
  task.metadata = { ...task.metadata, title: "Episode", filename: "C:/media/ep.mp4" };
  task.importResult = { skipped: false, imported: [{ hash: "h1" }] };
  task.emit("complete", task);
  const item = store.all()[0];
  assert.equal(item.lastRun.state, "complete");
  assert.equal(item.lastRun.title, "Episode");
  assert.equal(item.lastRun.imported, 1);
  assert.equal(item.lastResult, "complete");
  assert.ok(item.lastResultAt);
});

test("subscription records failed runs and keeps the error message", async () => {
  const { store, runner, queued } = makeRunner();
  store.add({ id: "fail", url: "https://example.com/fail", name: "Fail", interval: 1, intervalUnit: "days", lastDownload: 0, isPaused: false });
  await runner.runDue([store.all()[0]]);
  const task = queued[0];
  task.state = "error";
  task.activeError = new Error("network unavailable");
  task.emit("error", task.activeError, task);
  const item = store.all()[0];
  assert.equal(item.lastRun.state, "failed");
  assert.equal(item.lastRun.message, "network unavailable");
  assert.equal(item.lastResult, "failed");
});

test("subscription outcome broadcast fires for live UI refresh", async () => {
  const { store, runner, queued } = makeRunner();
  const seen = [];
  runner.onOutcome = (id, outcome) => seen.push({ id, state: outcome.state });
  store.add({ id: "live", url: "https://example.com/live", name: "Live", interval: 1, intervalUnit: "days", lastDownload: 0, isPaused: false });
  await runner.runDue([store.all()[0]]);
  const task = queued[0];
  task.state = "complete";
  task.metadata = { ...task.metadata, title: "Live episode" };
  task.importResult = { imported: [] };
  task.emit("complete", task);
  assert.deepEqual(seen, [{ id: "live", state: "complete" }]);
});

test("subscription UI renders queued, complete and failed run states", () => {
  const renderer = require("./helpers/renderer-source").rendererSource();
  assert.match(renderer, /sub\.lastRun/);
  assert.match(renderer, /最近执行/);
  assert.match(renderer, /run\.state === "complete"/);
  assert.match(renderer, /run\.state === "failed"/);
  assert.match(renderer, /已入库 " \+ run\.imported/);
  assert.match(renderer, /onSubscriptionsLoaded/);
});

test("archive configuration is recorded on the subscription", async () => {
  const { store, runner } = makeRunner();
  store.add({ id: "arch2", url: "https://example.com/a", name: "A", interval: 1, intervalUnit: "days", lastDownload: 0, isPaused: false });
  runner.buildArgs = () => ({ args: ["--download-archive", "C:/archive.txt"], metadata_args: [], prescript: [], postscript: [] });
  await runner.runDue([store.all()[0]]);
  const item = store.all()[0];
  assert.equal(item.archiveInfo.enabled, true);
  assert.equal(item.archiveInfo.file, "C:/archive.txt");
});
