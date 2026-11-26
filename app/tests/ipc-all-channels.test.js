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

function universal() {
  const fn = function () { return proxy; };
  const proxy = new Proxy(fn, {
    get(_t, prop) {
      if (prop === "then") return (resolve) => resolve(proxy);
      if (prop === "catch" || prop === "finally") return () => proxy;
      if (prop === "length") return 0;
      if (prop === "map" || prop === "filter" || prop === "slice" || prop === "concat") return () => [];
      if (prop === "forEach") return () => undefined;
      if (prop === "toString") return () => "";
      if (prop === "toJSON") return () => ({});
      if (prop === Symbol.iterator) return function* () {};
      return proxy;
    },
    apply() { return proxy; },
  });
  return proxy;
}

function fakeIpcMain() {
  const handlers = new Map();
  const listeners = new Map();
  return { handlers, listeners, handle(channel, fn) { handlers.set(channel, fn); }, on(channel, fn) { listeners.set(channel, fn); } };
}

function makeEvent(events) {
  return {
    sender: {
      send(...args) { events.push(args); },
      getAllWindows() { return []; },
      startDrag() {},
    },
  };
}

function buildContext() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-all-ipc-"));
  const events = [];
  const queue = new DownloadQueue({ intervalMs: 1000 });
  queue.addDownload = () => ({});
  const mediaA = path.join(dir, "a.mp4");
  const mediaB = path.join(dir, "b.mp4");
  fs.writeFileSync(mediaA, "x");
  fs.writeFileSync(mediaB, "y");

  const services = {
    config: new ConfigStore(dir),
    database: {
      getLibrarySetting: () => ({ value: true }),
      saveLibrarySetting: () => ({ changes: 1 }),
      getAllLibrarySettings: () => [],
      getMeta: () => null,
      setMeta: () => {},
    },
    library: {
      getLibraryByPage: () => ({ items: [], total: 0 }),
    getLibraryItemByUrl: () => null,
      getLibraryGroupedByPage: () => ({ groups: [] }),
      getItemsForGroup: () => [],
      getInfoJson: () => null,
      getSpriteSheet: () => null,
      getLibraryItem: () => null,
      getPlaybackQueue: () => [],
      upsertLibraryItem: (item) => item,
      updateLibraryItem: () => null,
      removeItemByHash: () => true,
      // vesper:deleteFile 只允许删除媒体库登记的文件；测试里把临时文件视为已登记。
      findByFilename: (filePath) => ({ hash: "h", filename: filePath }),
      relocateFile: () => ({}),
      getDerivedItems: () => [],
      findMissingFiles: () => [],
      applyRelocationMatches: () => ({ applied: [], skipped: [] }),
      addManyTags: () => [],
      updateManyItems: () => [],
      removeManyByHash: () => 0,
      getConfigurations: () => [],
      getAllURLDetectionPatterns: () => [],
      saveURLDetectionPattern: (item) => item,
      deleteURLDetectionPattern: () => 1,
      reorderURLDetectionPatterns: (ids) => ids,
      getAllTags: () => [],
      getAllCategories: () => [],
      addOrUpdatePointOfInterest: () => 1,
      getPointsOfInterestForPlaylist: () => [],
      deletePointOfInterest: () => 1,
      getSubtitleTracksForPlaylist: () => [],
      getMetricsCounts: () => ({}),
      getLibraryMetrics: () => ({}),
      getLastFileCheckAt: () => new Date().toISOString(),
      checkLibraryFiles: async () => ({}),
      existsLibraryUrl: () => false,
    },
    queue,
    subscriptions: { all: () => [], add() {}, remove() {}, update() {}, exportTo: () => ({}), importFile: () => [] },
    subscriptionRunner: { runDue: async () => [{ ok: true }] },
    storage: new LocalStorage(path.join(dir, "storage.json")),
    ffmpeg: { cancelByItemHash: () => true, verify: async () => true, add: async () => ({ ok: true }), binary: "ffmpeg" },
    FFmpegCommand: class {},
    FFmpegManager: { buildOutputPath: (input) => input },
    ytdlp: { binary: "yt-dlp", execute: async () => [], executeAllowingExit: async () => [], version: async () => [], verify: async () => true, setBinary() {}, getFormats: async () => [], getPlaylistItems: async () => [], getVideoUrl: async () => [], preview: async () => ({ entries: [] }) },
    installer: {
      installYtDlp: async () => ({}),
      installDeno: async () => ({}),
      installFFmpeg: async () => ({}),
    },
    app: {
      openExternal: async () => ({}),
      openHome: async () => ({}),
      setPowerSaveBlocker() {},
      setNotifications() {},
      minimize() {},
      maximize() {},
      chooseFiles: async () => ({ canceled: true }),
      browseForMediaFiles: async () => ({ canceled: true, filePaths: [] }),
      chooseFolder: async () => ({ canceled: true }),
      saveFile: async () => ({ canceled: true }),
      showFile: async () => ({ ok: true }),
      copyText: () => ({ ok: true }),
      getPathForFile: (file) => (file && file.path) || null,
    },
    tray: { create() {}, remove() {}, minToTray() {}, showApp() {} },
    clipboard: { start() {}, stop() {}, isRunning: () => false },
    system: { renameMediaFile: (source, name) => source, openFileWithApp: async () => ({}), exists: () => true },
    updater: { check: () => ({ status: "unconfigured" }) },
    executor: { runCustom: async () => ({}), start: async () => ({ done: Promise.resolve({}) }) },
    server: { runTool: async () => ({}), stop: async () => {} },
    pairing: { listPending: () => [], approveByCode: () => ({}), rejectByCode: () => true },
    deviceStore: { list: () => [], revoke: () => true },
    isAppInstalled: async () => false,
    openFileWithApp: async () => ({}),
    subtitleIndexer: { reindex: async () => ({}), reindexItem: async () => ({}), cancel() {} },
    backup: { info: () => ({}), backup: async () => ({ ok: true }), restore: async () => ({ ok: true }) },
    bundle: { exportables: () => ({}), export: () => ({}), open: () => ({}), apply: () => ({}) },
    buildArgs: () => ({ args: [], metadata_args: [], prescript: [], postscript: [] }),
    SimulatedDownload: class { constructor(options) { this.options = options; } },
    appService: null,
    browserWindows: { getAllWindows: () => [] },
    openPlayer: () => ({}),
    openLog: () => ({}),
  };
  services.appService = services.app;
  const ipcMain = fakeIpcMain();
  registerIpc({ ipcMain, services, senderFor: (event) => event.sender });
  return { dir, events, queue, services, ipcMain, mediaA, mediaB };
}

const ARGS = {
  "config:load": ["other-config"],
  "config:load-quiet": ["default-configuration"],
  "config:update": [{}],
  "config:delete": ["other-config"],
  "config:duplicate": ["default-configuration", "copy-x"],
  "config:rename": ["copy-x", "copy-y"],
  "config:save": ["default-configuration", {}],
  "vesper:setTitleBarTheme": ["dark"],
  "ytdlp:download": ["https://example.invalid/v", [], [], "default-configuration", false, [], []],
  "ytdlp:buildArgs": [{}],
  "ytdlp:version": [null],
  "ytdlp:formats": ["https://example.invalid/v", []],
  "ytdlp:preview": ["https://example.invalid/v", []],
  "ytdlp:extractLinks": ["https://example.invalid/v"],
  "ytdlp:classifyBatchUrls": ["https://example.invalid/v"],
  "ytdlp:playlistitems": ["https://example.invalid/v", []],
  "ytdlp:videourl": ["https://example.invalid/v", []],
  "ytdlp:simulate": ["single"],
  "ytdlp:verify": ["@media"],
  "ffmpegtools:verifyFfmpeg": ["ffmpeg"],
  "ffmpegtools:runTool": ["verifyFfmpeg", null, null],
  "ffmpegtools:cancel": ["hash-x"],
  "ffmpegtools:repairFile": [{ filename: "x.mp4" }],
  "download:cancel": ["id-x"],
  "download:pause": ["id-x"],
  "download:resume": ["id-x"],
  "download:restart": ["id-x", false],
  "download:restartWithOverride": ["id-x", "--format", "best"],
  "db:getLibrary": [null, 1, 50, [], [], "", "createdAt", "DESC", false],
  "db:importFileToLibrary": ["default-configuration", "@media", false, true, [], [], "", null, []],
  "db:getLibraryGrouped": [null, "uploader", 1, 50, "", [], [], "createdAt", "DESC", null],
  "db:getGroupItems": [null, "uploader", "key", 1, 50, "", [], [], "createdAt", "DESC"],
  "db:fetchInfoJson": ["F:/x.mp4"],
  "db:fetchSpritesheet": ["hash-x"],
  "db:saveURLDetectionPattern": [{ label: "x", pattern: "https://example.com/*" }],
  "db:deleteURLDetectionPattern": [1],
  "db:reorderURLDetectionPatterns": [[1, 2]],
  "db:getLibrarySettingValue": ["enableLibrary", false],
  "db:getLibraryItem": ["hash-x"],
  "db:relocateFile": ["hash-x", "F:/media.mp4"],
  "db:getDerivedItems": ["hash-x"],
  "db:selectRelocationFolder": [],
  "db:findMissingFiles": ["F:/media"],
  "db:applyRelocation": [[{ hash: "hash-x", match: { path: "F:/media/x.mp4" } }]],
  "db:addManyTags": [["hash-x"], { tags: ["x"], categories: [], mode: "append" }],
  "db:updateLibraryItems": [[{ hash: "hash-x", is_favorite: 1 }]],
  "db:removeItemsByHash": [["hash-x"]],
  "db:updateLibraryItem": [{ hash: "hash-x" }],
  "db:removeItemByHash": ["hash-x"],
  "db:getLibrarySetting": ["enableLibrary"],
  "db:saveLibrarySetting": ["enableLibrary", true],
  "db:addOrUpdatePointOfInterest": [{ playlist_id: 1, t_ms: 1, type: "bookmark" }],
  "db:getPointsOfInterest": [1],
  "db:deletePointOfInterest": [{ id: 1, playlist_id: 1 }],
  "db:reindexSubtitlesForLibraryItem": [1],
  "db:getSubtitleTracks": [1],
  "db:runTool": ["GetLibraryMetrics"],
  "player:open": [{ metadata: { id: "id-x" } }],
  "log:open": [{ metadata: { id: "id-x" } }],
  "media:command": ["play", { t: 0 }],
  "vesper:onDragStart": [["C:/a.mp4"], "icon.png"],
  "server:runTool": ["get_status", {}],
  "subscription:get": [],
  "subscription:runNow": ["sub-1"],
  "subscription:add": [{ id: "s1", url: "https://example.com", name: "n" }],
  "subscription:remove": ["s1"],
  "subscription:update": [{ id: "s1", url: "https://example.com", name: "n" }],
  "subscription:export": ["F:/x.json"],
  "subscription:import": ["F:/x.json"],
  "bundle:export": [{ filePath: "F:/x.stacherbundle", configNames: [] }],
  "bundle:open": ["F:/x.stacherbundle"],
  "bundle:apply": [{ filePath: "F:/x.stacherbundle", configs: [], includeGlobals: false, urlPatternIndexes: [], subscriptionIds: [] }],
  "dbbackup:backup": ["F:/x.db.gz"],
  "dbbackup:restore": ["F:/x.db.gz"],
  "vesper:saveFile": ["F:/x"],
  "vesper:saveFolder": ["F:/x"],
  "vesper:isAppInstalled": ["Chrome"],
  "vesper:getFileDropPath": [{ path: "C:/x.mp4" }],
  "vesper:expandMediaPaths": [["C:/x.mp4"]],
  "vesper:exportDiagnostics": [],
  "vesper:copyText": ["sample"],
  "db:getLibraryUrls": [["https://example.com"]],
  "vesper:openFileWithApp": ["C:/x.mp4", "vlc"],
  "vesper:openFile": ["F:/x"],
  "vesper:openExternal": ["https://example.com"],
  "vesper:showFile": ["C:/x.mp4"],
  "vesper:navigate": ["https://example.com"],
  "vesper:deleteFile": ["@delete"],
  "library:deleteFileByHash": ["missing-hash"],
  "vesper:powerSaveBlocker": [true],
  "vesper:notifications": [true],
  "vesperstorage:setItem": ["k", "v"],
  "vesperstorage:removeItem": ["k"],
  "vesper:renameFile": ["@rename", "new name"],
  "vesper:validateFile": ["C:/x.mp4"],
  "vesper:maxConcurrentDownloads": [4],
  "vesper:autoClear": [true],
  "vesper:clearDownload": ["id-x"],
  "vesper:clearDownloads": ["all"],
  "vesper:restartAllDownloadsWithState": ["all"],
};

const EXPECTED_ERRORS = {};
for (const key of ["vesper:quit", "window:quit", "vesper:minimize", "vesper:maximize", "window:minimize", "window:maximize"]) EXPECTED_ERRORS[key] = true;

test("all registered IPC channels are callable without missing-service crashes", async () => {
  const ctx = buildContext();
  const channels = [...ctx.ipcMain.handlers.keys()].sort();
  assert.equal(channels.length, 141);
  const failures = [];
  const invoked = [];
  for (const channel of channels) {
    const args = (ARGS[channel] || []).map((value) => {
      if (value === "@delete") { fs.writeFileSync(ctx.mediaB, "y"); return ctx.mediaB; }
      if (value === "@rename") { fs.writeFileSync(ctx.mediaA, "x"); return ctx.mediaA; }
      if (value === "@media") return path.join(__dirname, "..", "..", "test-media", "sample-5s.mp4");
      return value;
    });
    const event = makeEvent(ctx.events);
    try {
      const result = ctx.ipcMain.handlers.get(channel)(event, ...args);
      if (result && typeof result.then === "function") await result;
      invoked.push(channel);
    } catch (error) {
      if (EXPECTED_ERRORS[channel]) { invoked.push(channel); continue; }
      failures.push({ channel, error: String(error && error.message || error) });
    }
  }
  try { ctx.queue.stopManager(); } catch {}
  assert.deepEqual(failures, []);
  assert.equal(invoked.length, channels.length);
  fs.writeFileSync(require("./helpers/report-path").reportPath("ipc-all-channels.json"), JSON.stringify({ ok: true, total: channels.length, invoked: invoked.length, failures }, null, 2));
});
