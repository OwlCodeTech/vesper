"use strict";

// 第四阶段（性能与稳定性）回归测试。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { EventEmitter } = require("events");
const { DownloadTask, DownloadQueue } = require("../src/main/download/download");
const { DownloadHistoryStore } = require("../src/main/download/download-history");
const { SubscriptionStore } = require("../src/main/subscriptions/subscriptions");
const { killProcessTree } = require("../src/main/download/process-tree");
const { createEventForwarder } = require("../src/main/ipc");
const { SimulatedDownload } = require("../src/main/diagnostics/simulator");
const { createUrlPatternList } = require("../src/main/config/bundle-service");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

function controllableExecutor() {
  const runs = [];
  return {
    runs,
    calls: [],
    async runCustom(program, args) { this.calls.push([program, ...args]); },
    start(task) {
      let resolve;
      const done = new Promise((res) => { resolve = res; });
      runs.push({ task, finish: () => resolve({ metadata: { title: "T", filename: "/d/t.mp4" }, status: {} }) });
      return { done, kill: () => resolve({}) };
    },
  };
}

test("post-script does not run when a download is canceled", async () => {
  const executor = controllableExecutor();
  const task = new DownloadTask({ url: "https://example.com/c", postscript: ["post", "$title"], executor });
  const running = task.start();
  await sleep(5);
  task.cancel();
  await running;
  assert.equal(task.state, "canceled");
  assert.equal(executor.calls.length, 0);
});

test("post-script runs after a successful download", async () => {
  const executor = controllableExecutor();
  const task = new DownloadTask({ url: "https://example.com/ok", postscript: ["post", "$title"], executor });
  const running = task.start();
  await sleep(5);
  executor.runs[0].finish();
  await running;
  assert.equal(task.state, "complete");
  assert.deepEqual(executor.calls[0], ["post", "T"]);
});

test("resume all behaves like resuming each task", () => {
  const queue = new DownloadQueue({ intervalMs: 100000, autoSchedule: false });
  const a = new DownloadTask({ url: "https://a", executor: controllableExecutor() });
  const b = new DownloadTask({ url: "https://b", executor: controllableExecutor() });
  queue.addDownload(a); queue.addDownload(b);
  for (const task of [a, b]) { task.state = "paused"; task.process = { stale: true }; task.activeError = new Error("old"); }
  const changes = [];
  a.on("change", () => changes.push("a"));
  queue.resumeAllDownloads();
  for (const task of [a, b]) {
    assert.equal(task.state, "ready");
    assert.equal(task.process, null);
    assert.equal(task.activeError, null);
    assert.ok(task.log.includes("Download resumed by user"));
  }
  assert.ok(changes.length >= 1, "resume notifies the UI");
  queue.stopManager();
});

test("queue defaults to 3 concurrent downloads and starts new tasks without waiting for the timer", async () => {
  const queue = new DownloadQueue({ intervalMs: 100000 });
  assert.equal(queue.maxConcurrentDownloads, 3);
  const executor = controllableExecutor();
  const tasks = [1, 2, 3, 4].map((i) => new DownloadTask({ url: "https://q/" + i, executor }));
  const startedAt = Date.now();
  tasks.forEach((task) => queue.addDownload(task));
  await sleep(50);
  assert.ok(Date.now() - startedAt < 1000);
  assert.equal(tasks.filter((task) => task.state === "downloading").length, 3);
  assert.equal(tasks[3].state, "ready");
  executor.runs[0].finish();
  await sleep(50);
  assert.equal(tasks[3].state, "downloading", "next task starts once a slot frees up");
  executor.runs.slice(1).forEach((run) => run.finish());
  await sleep(20);
  queue.stopManager();
});

test("queue applies task defaults and emits task-added for the event forwarder", () => {
  const queue = new DownloadQueue({ intervalMs: 100000, autoSchedule: false });
  const executor = controllableExecutor();
  const onComplete = async () => ({});
  queue.setTaskDefaults({ executor, onComplete });
  const sent = [];
  createEventForwarder((channel) => sent.push(channel), queue, {});
  const original = queue.addDownload;
  const task = new DownloadTask({ url: "https://defaults" });
  queue.addDownload(task);
  assert.equal(queue.addDownload, original, "forwarder must not patch addDownload");
  assert.equal(task.executor, executor);
  assert.equal(task.onComplete, onComplete);
  assert.ok(sent.includes("download:status"));
  task.emit("change", task);
  assert.equal(sent.filter((channel) => channel === "download:status").length, 2);
  queue.stopManager();
});

test("download history debounces writes and flush persists pending changes", async () => {
  const dir = tmp("vesper-history-");
  const file = path.join(dir, "download-history.json");
  let writes = 0;
  const store = new DownloadHistoryStore(file, { debounceMs: 30, writer: (target, data) => { writes += 1; fs.writeFileSync(target, data); } });
  for (let i = 0; i < 10; i++) store.upsert({ id: "x", url: "https://x", state: i < 9 ? "downloading" : "complete" });
  assert.equal(writes, 0);
  await sleep(60);
  assert.equal(writes, 1);
  store.upsert({ id: "y", url: "https://y", state: "ready" });
  store.flush();
  assert.equal(writes, 2);
  const saved = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.deepEqual(saved.map((item) => item.id), ["y", "x"]);
  assert.equal(saved[1].state, "complete");
  fs.rmSync(dir, { recursive: true, force: true });
});

test("subscription check skips while the previous run is still going and reports errors", async () => {
  const dir = tmp("vesper-subs-");
  const errors = [];
  const store = new SubscriptionStore(dir, { intervalMs: 100000, onError: (error) => errors.push(error) });
  store.add({ id: "s1", name: "S", url: "https://example.com/c", interval: 1, intervalUnit: "minutes", lastDownload: 0 });
  let calls = 0;
  let release;
  store.onDue = () => { calls += 1; return new Promise((resolve) => { release = resolve; }); };
  const first = store.tick();
  const second = await store.tick();
  assert.equal(second.skipped, true);
  release();
  await first;
  assert.equal(calls, 1);
  store.onDue = () => { throw new Error("boom"); };
  await store.tick();
  assert.equal(errors[0].message, "boom");
  store.stop();
  fs.rmSync(dir, { recursive: true, force: true });
});

test("killProcessTree uses taskkill /T on Windows and child.kill elsewhere", () => {
  const spawned = [];
  const fakeSpawn = (cmd, args) => { spawned.push([cmd, ...args]); const e = new EventEmitter(); return e; };
  const child = { pid: 4242, kill: (signal) => { child.signal = signal; return true; } };
  killProcessTree(child, "SIGTERM", { platform: "win32", spawn: fakeSpawn });
  assert.deepEqual(spawned[0], ["taskkill", "/PID", "4242", "/T", "/F"]);
  assert.equal(child.signal, undefined);
  killProcessTree(child, "SIGINT", { platform: "linux", spawn: fakeSpawn });
  assert.equal(child.signal, "SIGINT");
  assert.equal(spawned.length, 1);
});

test("simulated download pushes progress events like a real download", async () => {
  const sim = new SimulatedDownload();
  const events = [];
  sim.on("progress", () => events.push(sim.status.percent_complete));
  sim.on("change", () => events.push(sim.state));
  await sim.start();
  assert.equal(sim.state, "complete");
  assert.deepEqual(events, ["downloading", 25, 50, 75, "complete"]);
  assert.equal(sim.getProgressState().log, undefined);
});

test("url pattern list reads from and writes to the library", () => {
  const rows = [{ pattern: "a" }];
  const list = createUrlPatternList({ getAllURLDetectionPatterns: () => [...rows], saveURLDetectionPattern: (item) => rows.push(item) });
  assert.equal(list.length, 1);
  assert.equal(list.push({ pattern: "b" }), 2);
  assert.deepEqual([...list].map((item) => item.pattern), ["a", "b"]);
  assert.equal(list.some((item) => item.pattern === "b"), true);
});
