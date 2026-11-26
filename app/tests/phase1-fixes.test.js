"use strict";

// 第一阶段修复的回归测试：下载进度推送、重新下载参数、删除文件、配置名称、媒体库类型筛选、
// local:// 路径限制、依赖安装错误提示、prompt() 替换。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { EventEmitter } = require("events");
const { DownloadTask } = require("../src/main/download/download");
const { YtDlpExecutor } = require("../src/main/download/ytdlp");
const { registerIpc, createEventForwarder } = require("../src/main/ipc");
const { ConfigStore } = require("../src/main/config/config-store");
const { buildArgs } = require("../src/main/download/args");
const { InstallService } = require("../src/main/platform/installer");
const { createLocalProtocolHandler, isInside, contentType } = require("../src/main/platform/local-protocol");
const { VesperDatabase, hasSqlite } = require("../src/main/library/database");
const { LibraryRepository } = require("../src/main/library/library-repository");

const tmp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function fakeIpcMain() {
  const handlers = new Map();
  return { handlers, handle(channel, fn) { handlers.set(channel, fn); }, on() {} };
}

test("download progress is pushed while downloading, throttled, and ends at 100", async () => {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = () => {};
  const executor = new YtDlpExecutor({ binary: "fake", spawn: () => child });
  const task = new DownloadTask({ url: "https://example.com/v", executor });
  const queue = Object.assign(new EventEmitter(), { emitsTaskAdded: true, downloadQueue: [], addDownload(t) { this.downloadQueue.push(t); this.emit("task-added", t); return t; }, areAllDownloadsComplete: () => false });
  const sent = [];
  createEventForwarder((channel, payload) => sent.push({ channel, payload, at: Date.now() }), queue, {});
  queue.addDownload(task);
  const running = task.start();
  await sleep(5);
  for (let i = 1; i <= 10; i++) {
    child.stdout.emit("data", Buffer.from(`[vesper] ${(i * 10).toFixed(1)}%,1.0MiB/s,00:${String(10 - i).padStart(2, "0")},10MiB,downloading,1,a.mp4\n`));
    await sleep(100);
  }
  await sleep(300);
  const progress = sent.filter((entry) => entry.channel === "download:progress");
  assert.ok(progress.length >= 3 && progress.length <= 6, "progress pushes: " + progress.length);
  assert.equal(progress[progress.length - 1].payload.status.percent_complete, 100);
  assert.equal(progress[0].payload.status.speed, "1.0MiB/s");
  assert.equal(progress[0].payload.log, undefined, "progress payload must not carry the log");
  for (let i = 1; i < progress.length; i++) assert.ok(progress[i].at - progress[i - 1].at >= 200, "pushes are throttled");
  child.emit("close", 0);
  await running;
  assert.equal(task.state, "complete");
});

test("no stale progress is pushed after the task leaves the downloading state", async () => {
  const task = new DownloadTask({ url: "https://example.com/v", executor: {} });
  task.state = "downloading";
  const events = [];
  task.on("progress", () => events.push("progress"));
  task.emitProgress();
  task.emitProgress();
  task.state = "complete";
  task.emit("change", task);
  await sleep(350);
  assert.deepEqual(events, ["progress"]);
});

test("ytdlp:buildArgs accepts a configuration name and gives the same args as the object", async () => {
  const dir = tmp("vesper-buildargs-");
  const config = new ConfigStore(dir);
  const ipcMain = fakeIpcMain();
  registerIpc({ ipcMain, services: { config, buildArgs, browserWindows: { getAllWindows: () => [] } }, senderFor: (e) => e.sender });
  const byName = await ipcMain.handlers.get("ytdlp:buildArgs")({}, "default-configuration");
  const byObject = await ipcMain.handlers.get("ytdlp:buildArgs")({}, config.load("default-configuration"));
  assert.ok(byName.args.length > 0);
  assert.ok(byName.args.includes("--output"));
  assert.deepEqual(byName.args, byObject.args);
});

test("config:load-quiet no longer redirects config:update to another configuration", async () => {
  const dir = tmp("vesper-config-target-");
  const config = new ConfigStore(dir);
  config.duplicate("default-configuration", "音频");
  const ipcMain = fakeIpcMain();
  registerIpc({ ipcMain, services: { config, browserWindows: { getAllWindows: () => [] } }, senderFor: (e) => e.sender });
  const sender = { send() {} };
  await ipcMain.handlers.get("config:load")({ sender }, "音频");
  await ipcMain.handlers.get("config:load-quiet")({}, "default-configuration");
  const edited = JSON.parse(JSON.stringify(config.load("音频")));
  edited.General.output.value = "edited-%(title)s.%(ext)s";
  await ipcMain.handlers.get("config:update")({ sender }, edited);
  config.cache.clear();
  assert.equal(config.load("音频").General.output.value, "edited-%(title)s.%(ext)s");
  assert.notEqual(config.load("default-configuration").General.output.value, "edited-%(title)s.%(ext)s");
  // 显式传入配置名时写入该配置。
  const other = JSON.parse(JSON.stringify(config.load("default-configuration")));
  other.General.output.value = "explicit.%(ext)s";
  await ipcMain.handlers.get("config:update")({ sender }, other, "default-configuration");
  config.cache.clear();
  assert.equal(config.load("default-configuration").General.output.value, "explicit.%(ext)s");
});

test("configurations with non-ASCII names are really deleted and renamed", () => {
  const dir = tmp("vesper-config-names-");
  const config = new ConfigStore(dir);
  config.duplicate("default-configuration", "测试");
  config.rename("测试", "音频 配置");
  assert.deepEqual(config.list(), ["default-configuration", "音频 配置"]);
  config.delete("音频 配置");
  assert.deepEqual(config.list(), ["default-configuration"]);
  assert.deepEqual(fs.readdirSync(dir).filter((name) => name.endsWith(".stacfg")), ["default-configuration.stacfg"]);
});

function deleteContext(items) {
  const removed = [];
  const sent = [];
  const library = {
    getLibraryItem: (hash) => items[hash] || null,
    removeItemByHash: (hash) => { removed.push(hash); return true; },
    findByFilename: (filePath) => Object.values(items).find((item) => path.resolve(item.filename).toLowerCase() === path.resolve(filePath).toLowerCase()) || null,
  };
  const ipcMain = fakeIpcMain();
  registerIpc({ ipcMain, services: { library, browserWindows: { getAllWindows: () => [] } }, senderFor: (e) => e.sender });
  const event = { sender: { send: (...args) => sent.push(args) } };
  return { ipcMain, removed, sent, event };
}

test("library:deleteFileByHash deletes the file and removes the entry", async () => {
  const dir = tmp("vesper-delete-");
  const file = path.join(dir, "a.mp4");
  fs.writeFileSync(file, "x");
  const ctx = deleteContext({ h1: { hash: "h1", filename: file } });
  const result = await ctx.ipcMain.handlers.get("library:deleteFileByHash")(ctx.event, "h1");
  assert.equal(result.ok, true);
  assert.equal(fs.existsSync(file), false);
  assert.deepEqual(ctx.removed, ["h1"]);
  assert.ok(ctx.sent.some((args) => args[0] === "db:itemRemoved" && args[1] === "h1"));
});

test("library:deleteFileByHash treats a missing file as deleted", async () => {
  const ctx = deleteContext({ h1: { hash: "h1", filename: path.join(os.tmpdir(), "vesper-does-not-exist.mp4") } });
  const result = await ctx.ipcMain.handlers.get("library:deleteFileByHash")(ctx.event, "h1");
  assert.equal(result.ok, true);
  assert.deepEqual(ctx.removed, ["h1"]);
});

test("library:deleteFileByHash keeps the entry when the file is busy", async (t) => {
  const busy = Object.assign(new Error("resource busy or locked"), { code: "EBUSY" });
  t.mock.method(fs.promises, "unlink", async () => { throw busy; });
  const ctx = deleteContext({ h1: { hash: "h1", filename: path.join(os.tmpdir(), "busy.mp4") } });
  const result = await ctx.ipcMain.handlers.get("library:deleteFileByHash")(ctx.event, "h1");
  assert.equal(result.ok, false);
  assert.equal(result.error.code, "EBUSY");
  assert.match(result.error.hint, /占用/);
  assert.deepEqual(ctx.removed, []);
});

test("vesper:deleteFile refuses paths that are not in the library", async () => {
  const dir = tmp("vesper-delete-guard-");
  const outside = path.join(dir, "outside.txt");
  fs.writeFileSync(outside, "keep");
  const ctx = deleteContext({});
  await assert.rejects(() => ctx.ipcMain.handlers.get("vesper:deleteFile")(ctx.event, outside), /拒绝删除/);
  assert.equal(fs.existsSync(outside), true);
});

test("library type filter is applied in the query, so totals and pages are correct", { skip: !hasSqlite }, () => {
  const dir = tmp("vesper-kind-");
  const db = new VesperDatabase({ dir });
  try {
    const insert = db.db.prepare("INSERT INTO playlist(parentHash,hash,configuration,title,url,filename,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?,?)");
    const now = Date.now();
    for (let i = 0; i < 150; i++) insert.run("p", "v" + i, "default-configuration", "Video " + i, "https://x/" + i, "C:\\media\\video" + i + ".MP4", new Date(now + i * 1000).toISOString(), new Date().toISOString());
    for (let i = 0; i < 30; i++) insert.run("p", "a" + i, "default-configuration", "Audio " + i, "https://y/" + i, "C:\\media\\audio" + i + ".m4a", new Date(now - i * 1000).toISOString(), new Date().toISOString());
    insert.run("p", "o1", "default-configuration", "Doc", "https://z", "C:\\media\\notes.txt", new Date(now).toISOString(), new Date().toISOString());
    const repo = new LibraryRepository(db);
    const audio = repo.getLibraryByPage({ page: 1, pageSize: 100, filters: { kind: "audio" } });
    assert.equal(audio.total, 30);
    assert.equal(audio.items.length, 30);
    assert.equal(repo.getLibraryByPage({ pageSize: 100, filters: { kind: "video" } }).total, 150);
    assert.equal(repo.getLibraryByPage({ pageSize: 100, filters: { kind: "other" } }).total, 1);
    assert.equal(repo.getLibraryByPage({ pageSize: 100, filters: { kind: "all" } }).total, 181);
    const grouped = repo.getLibraryGroupedByPage(null, "uploader", 1, 20, "", [], [], "createdAt", "DESC", { kind: "audio" });
    assert.equal(grouped.total_items, 30);
    assert.equal(repo.findByFilename("C:\\media\\audio3.m4a")?.hash, "a3");
    if (process.platform === "win32") assert.equal(repo.findByFilename("c:\\MEDIA\\audio3.M4A")?.hash, "a3");
    assert.equal(repo.findByFilename("C:\\media\\missing.m4a"), null);
  } finally { db.close(); }
});

test("local:// only serves allowed paths", async () => {
  const root = tmp("vesper-local-allowed-");
  const allowedFile = path.join(root, "clip.m4a");
  fs.writeFileSync(allowedFile, "abc");
  const outside = tmp("vesper-local-outside-");
  const secret = path.join(outside, "secret.txt");
  fs.writeFileSync(secret, "secret");
  const handler = createLocalProtocolHandler({ isAllowed: (p) => isInside(p, root) });
  const toUrl = (p) => "local://" + p.split(path.sep).join("/");
  const ok = await handler({ url: toUrl(allowedFile), method: "GET", headers: new Headers() });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get("Content-Type"), "audio/mp4");
  assert.equal(ok.headers.get("Access-Control-Allow-Origin"), null);
  const denied = await handler({ url: toUrl(secret), method: "GET", headers: new Headers() });
  assert.equal(denied.status, 403);
  const traversal = await handler({ url: toUrl(path.join(root, "..", path.basename(outside), "secret.txt")), method: "GET", headers: new Headers() });
  assert.equal(traversal.status, 403);
  if (process.platform === "win32") {
    assert.equal(isInside(allowedFile.toUpperCase(), root.toLowerCase()), true);
    const windows = await handler({ url: "local://C/Windows/win.ini", method: "GET", headers: new Headers() });
    assert.equal(windows.status, 403);
  }
  assert.equal(isInside(root + "-sibling", root), false);
  assert.equal(contentType("a.webp"), "image/webp");
  assert.equal(contentType("a.vtt"), "text/vtt");
});

test("installer explains GitHub failures and timeouts in Chinese", async () => {
  const make = (fetch) => new InstallService({ home: tmp("vesper-install-msg-"), platform: "win32", fetch, timeoutMs: 50 });
  await assert.rejects(make(async () => ({ ok: false, status: 403 })).installYtDlp(), (error) => /GitHub 访问受限/.test(error.message) && /403/.test(error.message));
  await assert.rejects(make(async () => ({ ok: true, json: async () => ({ assets: [] }) })).installYtDlp(), /没有适用于当前系统/);
  // AbortSignal.timeout 的定时器不会阻止进程退出，这里额外挂一个定时器让测试等到超时。
  const keepAlive = setTimeout(() => {}, 2000);
  await assert.rejects(make(async (_url, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener("abort", () => reject(options.signal.reason));
  })).installYtDlp(), /超时/);
  clearTimeout(keepAlive);
  await assert.rejects(make(async () => ({ ok: false, status: 404 })).installFFmpeg(), /找不到下载资源/);
});

test("renderer no longer calls prompt() and uses the in-app dialog", () => {
  const app = require("./helpers/renderer-source").rendererSource();
  assert.equal(/(^|[^\w.])prompt\(/m.test(app), false);
  assert.ok(app.includes("promptDialog({"));
  assert.match(app, /async function requeueHistory[\s\S]*?loadConfigQuiet\(name\)[\s\S]*?buildArgs\(config\)/);
  assert.match(app, /deleteFileByHash\(item\.hash\)/);
  assert.match(app, /onDownloadProgress\(/);
});
