"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { registerIpc } = require("../src/main/ipc");
const { ConfigStore } = require("../src/main/config/config-store");
const { DownloadQueue } = require("../src/main/download/download");
const { LocalStorage } = require("../src/main/storage/storage");

function fakeIpcMain() {
  const handlers = new Map();
  const listeners = new Map();
  return { handlers, listeners, handle(channel, fn) { handlers.set(channel, fn); }, on(channel, fn) { listeners.set(channel, fn); } };
}

function sender(events) {
  return {
    send(...args) { events.push(args); },
    startDrag(payload) { events.push(["startDrag", payload]); },
  };
}

function build(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-ipc-extra-"));
  const queue = new DownloadQueue({ intervalMs: 1000 });
  const events = [];
  const services = {
    config: new ConfigStore(dir),
    database: {
      getLibrarySetting: () => ({ value: true }),
      saveLibrarySetting: () => ({ changes: 1 }),
      getAllLibrarySettings: () => [],
    },
    library: {
      getAllTags: () => ["alpha", "beta"],
      getAllCategories: () => ["Education"],
      getLibraryByPage: () => ({ items: [], total: 0 }),
      getPointsOfInterestForPlaylist: () => [],
      getSubtitleTracksForPlaylist: () => [],
      getConfigurations: () => [],
      saveURLDetectionPattern: (item) => item,
      getAllURLDetectionPatterns: () => [],
      deleteURLDetectionPattern: () => 1,
      reorderURLDetectionPatterns: (ids) => ids,
      updateLibraryItem: () => null,
      removeItemByHash: () => true,
      upsertLibraryItem: (item) => item,
    },
    queue,
    subscriptions: { all: () => [], add() {}, remove() {}, update() {}, exportTo: () => ({}), importFile: () => [] },
    storage: new LocalStorage(path.join(dir, "storage.json")),
    ffmpeg: { cancelByItemHash: (hash) => hash === "h1", verify: async () => true },
    FFmpegCommand: class {},
    FFmpegManager: { buildOutputPath: (input) => input },
    ytdlp: {},
    installer: {},
    app: {
      openExternal: async (url) => ({ url }),
      openHome: async () => ({ ok: true }),
      setPowerSaveBlocker() {},
      setNotifications() {},
      minimize() {},
      maximize() {},
      chooseFiles: async () => ({ canceled: true }),
      chooseFolder: async () => ({ canceled: true }),
      saveFile: async () => ({ canceled: true }),
      getPathForFile: () => "C:/tmp/file.mp4",
    },
    tray: { create() {}, remove() {}, minToTray() {}, showApp() {} },
    license: {},
    licenseWindow: {},
    clipboard: { start() {}, stop() {} },
    system: { renameMediaFile: (from, to) => to },
    updater: { quitAndInstall: () => ({ ok: true }) },
    executor: {},
    server: {},
    pairing: {},
    deviceStore: {},
    isAppInstalled: async () => false,
    openFileWithApp: async () => ({}),
    subtitleIndexer: { reindex: async () => ({ done: true }), reindexItem: async () => ({}), cancel() {} },
    backup: { info: () => ({ sizeBytes: 0 }), backup: async () => ({ ok: true }), restore: async () => ({ ok: true }) },
    bundle: { exportables: () => ({}), export: () => ({}), open: () => ({}), apply: () => ({}) },
    buildArgs: () => ({ args: [], metadata_args: [], prescript: [], postscript: [] }),
  };
  for (const [key, value] of Object.entries(overrides)) {
    services[key] = value === null ? services[key] : value;
  }
  services.appService = services.app;
  const ipcMain = fakeIpcMain();
  registerIpc({ ipcMain, services, senderFor: (event) => event.sender });
  return { ipcMain, services, queue, events, dir };
}

test("media commands forward between windows", async () => {
  const ctx = build();
  const event = { sender: sender(ctx.events) };
  await ctx.ipcMain.handlers.get("media:command")(event, "play", { t: 1 });
  assert.deepEqual(ctx.events[0], ["media:onCommand", "play", { t: 1 }]);
});

test("drag start uses sender.startDrag with file list", async () => {
  const ctx = build();
  const event = { sender: sender(ctx.events) };
  await ctx.ipcMain.handlers.get("vesper:onDragStart")(event, ["C:/a.mp4", ""], "icon.png");
  const drag = ctx.events.find((entry) => entry[0] === "startDrag");
  assert.ok(drag);
  assert.deepEqual(drag[1].files, ["C:/a.mp4"]);
});

test("storage set/remove/clear round-trip", async () => {
  const ctx = build();
  const event = { sender: sender(ctx.events) };
  await ctx.ipcMain.handlers.get("vesperstorage:setItem")(event, "k", "v");
  assert.equal(ctx.services.storage.getItem("k"), "v");
  await ctx.ipcMain.handlers.get("vesperstorage:removeItem")(event, "k");
  assert.equal(ctx.services.storage.getItem("k"), undefined);
  await ctx.ipcMain.handlers.get("vesperstorage:setItem")(event, "a", 1);
  await ctx.ipcMain.handlers.get("vesperstorage:clear")(event);
  assert.equal(ctx.services.storage.getItem("a"), undefined);
});

test("tags and categories query channels work", async () => {
  const ctx = build();
  assert.deepEqual(await ctx.ipcMain.handlers.get("db:getAllTags")({}), ["alpha", "beta"]);
  assert.deepEqual(await ctx.ipcMain.handlers.get("db:getAllCategories")({}), ["Education"]);
});

test("max concurrent downloads and auto clear mutate queue", async () => {
  const ctx = build();
  const event = { sender: sender(ctx.events) };
  await ctx.ipcMain.handlers.get("vesper:maxConcurrentDownloads")(event, 4);
  assert.equal(ctx.queue.maxConcurrentDownloads, 4);
  await ctx.ipcMain.handlers.get("vesper:autoClear")(event, true);
  assert.equal(ctx.queue.clearFromQueueOnComplete, true);
});

test("ffmpeg cancel delegates by item hash", async () => {
  const ctx = build();
  assert.equal(await ctx.ipcMain.handlers.get("ffmpegtools:cancel")({}, "h1"), true);
  assert.equal(await ctx.ipcMain.handlers.get("ffmpegtools:cancel")({}, "nope"), false);
});

test("import dialog and file drop path channels respond", async () => {
  const ctx = build();
  const event = { sender: sender(ctx.events) };
  await ctx.ipcMain.handlers.get("vesper:importDialog")(event);
  assert.deepEqual(ctx.events[0], ["vesper:triggerImport"]);
  assert.equal(await ctx.ipcMain.handlers.get("vesper:getFileDropPath")(event, { path: "C:/x" }), "C:/tmp/file.mp4");
});

test("clearDownload marks cleared and preserves queue entry", async () => {
  const ctx = build();
  const { DownloadTask } = require("../src/main/download/download");
  const task = new DownloadTask({ url: "https://example.com/clear", executor: { start: async () => ({ done: Promise.resolve({}) }) } });
  task.state = "complete";
  ctx.queue.addDownload(task);
  await ctx.ipcMain.handlers.get("vesper:clearDownload")({}, task.id);
  assert.equal(task.metadata.is_cleared, true);
  assert.equal(ctx.queue.downloadQueue.length, 1);
  ctx.queue.stopManager();
});
test("dependency verification IPC returns structured ok and path values", async () => {
  const services = {
    ytdlp: { binary: "yt-dlp", verify: async () => true },
    executor: { setBinary() {} },
    ffmpeg: { binary: "ffmpeg", verify: async () => true },
    installer: { installYtDlp: async () => ({ ok: true }), installDeno: async () => ({ ok: true }), installFFmpeg: async () => ({ ok: true }) },
  };
  const ipcMain = fakeIpcMain();
  registerIpc({ ipcMain, services, senderFor: () => ({ send() {} }) });
  const ytdlp = await ipcMain.handlers.get("ytdlp:verify")({ sender: { send() {} } });
  const ffmpeg = await ipcMain.handlers.get("ffmpegtools:verifyFfmpeg")({ sender: { send() {} } });
  assert.equal(ytdlp.ok, true);
  assert.equal(ytdlp.path, "yt-dlp");
  assert.equal(ffmpeg.ok, true);
  assert.equal(ffmpeg.path, "ffmpeg");
});
