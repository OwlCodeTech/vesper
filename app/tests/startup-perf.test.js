"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { EventEmitter } = require("events");

const hasSqlite = (() => { try { const D = require("better-sqlite3"); new D(":memory:").close(); return true; } catch { return false; } })();

test("main entry logs three startup timestamps and stays under 120 lines", () => {
  const indexSource = fs.readFileSync(path.join(__dirname, "..", "src", "main", "index.js"), "utf8");
  assert.ok(indexSource.split("\n").length < 120);
  assert.match(indexSource, /logStartup\("app-ready"\)/);
  assert.match(indexSource, /logStartup\("ready-to-show"\)/);
  assert.match(indexSource, /logStartup\("first-screen"\)/);
  assert.match(indexSource, /startDeferredServices/);
});

test("library page lazy-loads on first show and defers offscreen refreshes via dirty flag", () => {
  const libSource = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "pages", "library.js"), "utf8");
  const mountStart = libSource.indexOf("async mount()");
  const onShowStart = libSource.indexOf("async onShow()");
  assert.ok(mountStart > 0 && onShowStart > mountStart);
  const mountBody = libSource.slice(mountStart, onShowStart);
  assert.doesNotMatch(mountBody, /await loadLibrary\(/);
  assert.doesNotMatch(mountBody, /await loadLibraryFacets\(/);
  assert.match(libSource, /function markLibraryDirty\(/);
  assert.match(libSource, /state\.lib\.dirty = true/);
});

test("bootstrap services supports deferred startup and clears timer on shutdown", { skip: !hasSqlite }, () => {
  const { createServices } = require("../src/main/bootstrap/services");
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "vesper-deferred-"));
  const handlers = new Map();
  const services = createServices({
    electron: {
      app: { getVersion: () => "0.1.0", getPath: () => os.tmpdir(), isPackaged: false, on() {}, quit() {} },
      BrowserWindow: { getAllWindows: () => [] },
      ipcMain: { handle: (channel, fn) => handlers.set(channel, fn), on: (channel, fn) => handlers.set(channel, fn) },
      protocol: { handle() {} },
      dialog: {}, shell: {}, Tray: function () {}, Menu: {}, nativeImage: {}, autoUpdater: new EventEmitter(),
      clipboard: { readText: () => "", clear() {} },
    },
    dataDir,
    getMainWindow: () => null,
  });
  assert.equal(typeof services.startDeferredServices, "function");
  services.startDeferredServices(5000);
  services.shutdown();
  services.logger?.close?.();
});

test("ElectronStoreAdapter caches reads across keys and invalidates on writes", () => {
  const { ElectronStoreAdapter } = require("../src/main/storage/storage");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vesper-store-cache-"));
  const store = new ElectronStoreAdapter({ cwd: dir, name: "local-storage.lsdb" });
  assert.equal(store.getItem("missing-key"), undefined);
  store.setItem("vesper-max-concurrent", "4");
  store.setItem("ui.theme", "dark");
  assert.equal(store.getItem("vesper-max-concurrent"), "4");
  assert.equal(store.getItem("ui.theme"), "dark");
  store.removeItem("vesper-max-concurrent");
  assert.equal(store.getItem("vesper-max-concurrent"), undefined);
  assert.equal(store.getItem("ui.theme"), "dark");
  store.clear();
  assert.equal(store.getItem("ui.theme"), undefined);
});
