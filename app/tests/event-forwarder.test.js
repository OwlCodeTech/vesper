"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("events");
const { createEventForwarder } = require("../src/main/ipc");

class FakeWindow {
  constructor() { this.sent = []; this.destroyed = false; this.webContents = {
    isDestroyed: () => this.destroyed,
    mainFrame: { isDestroyed: () => false },
    send: (channel, ...args) => this.sent.push({ channel, args }),
  }; }
}

test("event forwarder broadcasts to all windows and updates tray icon", () => {
  const queue = new EventEmitter();
  queue.downloadQueue = [];
  queue.emitsTaskAdded = true;
  queue.addDownload = (task) => { queue.downloadQueue.push(task); queue.emit("task-added", task); return task; };
  queue.areAllDownloadsComplete = () => queue.downloadQueue.every((t) => ["complete", "error", "canceled"].includes(t.state));
  const broadcasts = [];
  const iconCalls = [];
  const winA = new FakeWindow();
  const winB = new FakeWindow();
  const cleanup = createEventForwarder((channel, ...args) => {
    broadcasts.push({ channel, args });
    for (const win of [winA, winB]) win.webContents.send(channel, ...args);
  }, queue, { setTrayIcon: (downloading) => iconCalls.push(downloading) });

  const task = new EventEmitter();
  task.id = "t1";
  task.getState = () => ({ metadata: { id: "t1" }, state: "downloading" });
  queue.addDownload(task);
  assert.ok(broadcasts.some((b) => b.channel === "download:status"));

  task.emit("change");
  assert.ok(broadcasts.length > 1);
  assert.ok(winA.sent.length > 0 && winB.sent.length > 0);
  assert.equal(iconCalls[iconCalls.length - 1], true);

  task.state = "complete";
  queue.downloadQueue[0].state = "complete";
  task.emit("complete");
  assert.equal(iconCalls[iconCalls.length - 1], false);
  cleanup();
});

test("event forwarder forwards download:error with original payload", () => {
  const queue = new EventEmitter();
  queue.downloadQueue = [];
  queue.emitsTaskAdded = true;
  queue.addDownload = (task) => { queue.downloadQueue.push(task); queue.emit("task-added", task); return task; };
  queue.areAllDownloadsComplete = () => false;
  const win = new FakeWindow();
  createEventForwarder((channel, ...args) => win.webContents.send(channel, ...args), queue, { setTrayIcon: () => {} });
  const task = new EventEmitter();
  task.id = "t-err";
  task.getState = () => ({ metadata: { id: "t-err" }, state: "error" });
  queue.addDownload(task);
  const error = new Error("boom");
  error.type = "format_unavailable_error";
  task.emit("error", error);
  const errorSent = win.sent.find((entry) => entry.channel === "download:error");
  assert.ok(errorSent, "download:error should be sent");
  assert.equal(errorSent.args[0].message, "boom");
  assert.equal(errorSent.args[0].type, "format_unavailable_error");
  assert.equal(errorSent.args[0].downloadId, "t-err");
});

test("forwarder skips destroyed windows safely", () => {
  const queue = new EventEmitter();
  queue.downloadQueue = [];
  queue.emitsTaskAdded = true;
  queue.addDownload = (task) => { queue.downloadQueue.push(task); queue.emit("task-added", task); return task; };
  queue.areAllDownloadsComplete = () => true;
  const destroyed = new FakeWindow();
  destroyed.destroyed = true;
  let crashed = false;
  try {
    createEventForwarder((channel, ...args) => destroyed.webContents.send(channel, ...args), queue, { setTrayIcon: () => {} });
    const task = new EventEmitter();
    task.id = "t2";
    task.getState = () => ({ metadata: { id: "t2" }, state: "ready" });
    queue.addDownload(task);
    task.emit("change");
  } catch { crashed = true; }
  assert.equal(crashed, false);
});
