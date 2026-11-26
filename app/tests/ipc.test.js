"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { ConfigStore } = require("../src/main/config/config-store");
const { registerIpc } = require("../src/main/ipc");
const { DownloadQueue, DownloadTask } = require("../src/main/download/download");

function fakeIpcMain() {
  const handlers = new Map();
  const listeners = new Map();
  return { handlers, listeners, handle(channel, fn) { handlers.set(channel, fn); }, on(channel, fn) { listeners.set(channel, fn); } };
}

test("config store loads, saves, duplicates and lists", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-config-"));
  const store = new ConfigStore(dir);
  const config = store.load();
  assert.equal(config.General.output.value, "~/Downloads/");
  store.save("custom", config);
  assert.ok(store.list().includes("custom"));
  const duplicate = store.duplicate("custom", "copy");
  assert.equal(duplicate, true);
  assert.equal(store.load("copy").General.output.value, config.General.output.value);
  assert.equal(store.duplicate("custom", "copy"), false);
});

test("IPC registers core channels and routes library calls", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-ipc-"));
  const config = new ConfigStore(dir);
  const db = { getLibrarySetting: async () => null, saveLibrarySetting: async () => ({}) };
  const library = {
    getLibraryByPage: async () => ({ items: [], total: 0 }),
    getLibraryItem: async () => null,
    updateLibraryItem: async () => null,
    removeItemByHash: async () => 0,
    getConfigurations: async () => [],
    getAllTags: async () => [],
    getAllCategories: async () => [],
  };
  const queue = new DownloadQueue({ intervalMs: 1000 });
  queue.addDownload(new DownloadTask({ url: "https://example.com", executor: { start: async () => ({ done: new Promise(() => {}) }), runCustom: async () => ({}) } }));
  const ipcMain = fakeIpcMain();
  const channels = registerIpc({ ipcMain, services: { config, database: db, library, queue, subscriptions: { all: () => [] } } });
  assert.ok(channels.includes("download:state"));
  assert.ok(channels.includes("db:getLibrary"));
  const events = [];
  assert.equal(await ipcMain.handlers.get("db:getLibrary")({ sender: { send: (...args) => events.push(args) } }, { page: 1 }), undefined);
  assert.equal(events[0][0], "db:libraryDataFetched");
  assert.ok(Array.isArray(await ipcMain.handlers.get("download:state")({})));
  const storage = { values: new Map([["startupConfigComplete", "7.1.13"]]), getItem(key) { return this.values.get(key); } };
  registerIpc({ ipcMain, services: { config, database: db, library, queue, subscriptions: { all: () => [] }, storage } });
  const syncEvent = {};
  ipcMain.listeners.get("vesperstorage:getItem")(syncEvent, "startupConfigComplete");
  assert.equal(syncEvent.returnValue, "7.1.13");
  queue.stopManager();
});
