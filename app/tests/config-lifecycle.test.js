"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { ConfigStore } = require("../src/main/config/config-store");
const { registerIpc } = require("../src/main/ipc");

function fakeIpcMain() {
  const handlers = new Map();
  return { handlers, handle(c, f) { handlers.set(c, f); }, on() {} };
}

test("config lifecycle: load event, update broadcast, delete protection", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-config-lifecycle-"));
  const store = new ConfigStore(dir);
  const ffmpegCalls = [];
  const queue = { downloadQueue: [], stopManager() {} };
  const events = [];
  const services = {
    config: store,
    database: { getLibrarySetting: () => null, saveLibrarySetting: () => ({}) },
    library: { getLibraryByPage: () => ({ items: [], total: 0 }), getLibraryItem: () => null, updateLibraryItem: () => null, removeItemByHash: () => true, getConfigurations: () => [], getAllTags: () => [], getAllCategories: () => [], getPointsOfInterestForPlaylist: () => [], getSubtitleTracksForPlaylist: () => [] },
    queue,
    subscriptions: { all: () => [] },
    storage: null,
    ffmpeg: { setCustomPath: (value) => ffmpegCalls.push(value) },
    FFmpegCommand: class {},
    FFmpegManager: { buildOutputPath: (i) => i },
    ytdlp: {},
    installer: {},
    app: { openExternal: async (url) => ({ url }), openHome: async () => ({}), setPowerSaveBlocker() {}, setNotifications() {}, minimize() {}, maximize() {}, chooseFiles: async () => ({ canceled: true }), chooseFolder: async () => ({ canceled: true }), saveFile: async () => ({ canceled: true }), showFile: async () => ({ ok: true }), browseForMediaFiles: async () => ({ canceled: true, filePaths: [] }), getPathForFile: () => null },
    tray: { create() {}, remove() {}, minToTray() {}, showApp() {} },
    license: {},
    licenseWindow: {},
    clipboard: { start() {}, stop() {} },
    system: { renameMediaFile: (from) => from, exists: () => true, openFileWithApp: async () => ({}), isValidUrl: () => true },
    updater: { quitAndInstall: () => ({ ok: true }) },
    executor: {},
    server: {},
    pairing: {},
    deviceStore: {},
    isAppInstalled: async () => false,
    openFileWithApp: async () => ({}),
    subtitleIndexer: {},
    backup: { info: () => ({}), backup: async () => ({}), restore: async () => ({}) },
    bundle: { exportables: () => ({}), export: () => ({}), open: () => ({}), apply: () => ({}) },
    buildArgs: () => ({}),
    SimulatedDownload: class {},
    browserWindows: { getAllWindows: () => [] },
  };
  const ipcMain = fakeIpcMain();
  registerIpc({ ipcMain, services, senderFor: (event) => event.sender });
  const sender = { send: (...args) => events.push(args) };

  const loaded = await ipcMain.handlers.get("config:load")({ sender }, "default-configuration");
  assert.equal(loaded, undefined);
  const loadEvent = events.find((entry) => entry[0] === "config:loaded");
  assert.ok(loadEvent);
  assert.equal(loadEvent[1], "default-configuration");
  assert.ok(loadEvent[2].General.output);

  await ipcMain.handlers.get("config:duplicate")({ sender }, "default-configuration", "copy-a");
  assert.ok(store.list().includes("copy-a"));
  const available = await ipcMain.handlers.get("config:available")({ sender });
  assert.deepEqual(available, ["copy-a"]);

  await ipcMain.handlers.get("config:rename")({ sender }, "copy-a", "copy-b");
  assert.ok(store.list().includes("copy-b"));
  assert.ok(!store.list().includes("copy-a"));

  await ipcMain.handlers.get("config:delete")({ sender }, "copy-b");
  assert.ok(!store.list().includes("copy-b"));

  const deleted = await ipcMain.handlers.get("config:delete")({ sender }, "default-configuration");
  assert.ok(deleted.General.output);
  assert.equal(fs.existsSync(path.join(dir, "default-configuration.stacfg")), true);

  const updated = await ipcMain.handlers.get("config:update")({ sender }, store.load("default-configuration"));
  assert.equal(updated, undefined);
  assert.ok(events.some((entry) => entry[0] === "config:updated"));

  fs.writeFileSync(require("./helpers/report-path").reportPath("config-lifecycle.json"), JSON.stringify({ ok: true, events: events.map((e) => e[0]), ffmpegCalls }, null, 2));
});
