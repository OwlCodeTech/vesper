"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { EventEmitter } = require("events");

const hasSqlite = (() => { try { const D = require("better-sqlite3"); new D(":memory:").close(); return true; } catch { return false; } })();

function fakeElectron(sent) {
  const handlers = new Map();
  const win = { isDestroyed: () => false, webContents: { send: (channel, ...args) => sent.push([channel, ...args]) } };
  return {
    handlers,
    electron: {
      app: { getVersion: () => "0.1.0", getPath: () => os.tmpdir(), isPackaged: false, on() {}, quit() {} },
      BrowserWindow: { getAllWindows: () => [win] },
      ipcMain: { handle: (channel, fn) => handlers.set(channel, fn), on: (channel, fn) => handlers.set(channel, fn), removeHandler() {} },
      protocol: { handle() {} },
      dialog: {}, shell: {}, Tray: function () {}, Menu: {}, nativeImage: {}, autoUpdater: new EventEmitter(),
      clipboard: { readText: () => "", clear() {} },
    },
  };
}

test("bootstrap services wires queue events to windows, tray and download history", { skip: !hasSqlite }, async () => {
  const { createServices } = require("../src/main/bootstrap/services");
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "vesper-bootstrap-"));
  const sent = [];
  const { electron, handlers } = fakeElectron(sent);
  const services = createServices({ electron, dataDir, getMainWindow: () => null });
  try {
    assert.ok(handlers.has("ytdlp:download"));
    assert.ok(handlers.has("config:load"));
    assert.equal(services.queue.maxConcurrentDownloads, 3);
    const trayStates = [];
    services.tray.setTrayIcon = (downloading) => trayStates.push(downloading);
    services.startEventForwarding();
    const task = new EventEmitter();
    Object.assign(task, {
      id: "t1", url: "https://example.com/v", configuration: "default-configuration", state: "ready", sub_state: "",
      metadata: { id: "t1", title: "demo", filename: "", thumbnail: "", is_cleared: false }, status: {}, log: [],
      getState() { return { metadata: { ...this.metadata }, sub_state: "", status: {}, state: this.state, log: [] }; },
      getProgressState() { return { metadata: { id: "t1" }, state: this.state, status: {} }; },
      start() { this.state = "downloading"; this.emit("change"); setTimeout(() => { this.state = "complete"; this.emit("change"); }, 5); },
    });
    services.queue.stopManager?.();
    services.queue.addDownload(task);
    task.state = "complete";
    task.emit("change");
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.ok(sent.some(([channel]) => channel === "download:status"), "status forwarded to windows");
    assert.ok(trayStates.length > 0, "tray icon updated");
    services.queue.historyStore.flush();
    const history = JSON.parse(fs.readFileSync(path.join(dataDir, "download-history.json"), "utf8"));
    assert.equal(history[0].id, "t1");
    assert.equal(history[0].state, "complete");
  } finally {
    services.shutdown();
    services.logger?.close?.();
  }
});

test("index.js keeps only lifecycle code and no monkey patches remain", () => {
  const index = fs.readFileSync(path.join(__dirname, "..", "src", "main", "index.js"), "utf8");
  assert.ok(index.split("\n").length < 120, "index.js should stay under 120 lines");
  const mainDir = path.join(__dirname, "..", "src", "main");
  const sources = fs.readdirSync(mainDir, { recursive: true }).filter((name) => String(name).endsWith(".js")).map((name) => fs.readFileSync(path.join(mainDir, String(name)), "utf8")).join("\n");
  assert.doesNotMatch(sources, /queue\.addDownload\s*=/);
  assert.doesNotMatch(sources, /new Proxy\(/);
});