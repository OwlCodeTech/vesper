"use strict";

const { EventEmitter } = require("events");
const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { ConfigStore } = require("../src/main/config/config-store");
const { DownloadQueue, DownloadTask } = require("../src/main/download/download");
const { registerIpc } = require("../src/main/ipc");

function fakeIpcMain() {
  const handlers = new Map();
  return { handlers, handle(channel, fn) { handlers.set(channel, fn); } };
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-e2e-ipc-"));
  const queue = new DownloadQueue({ intervalMs: 1000 });
  const task = new DownloadTask({ url: "https://example.invalid/ipc", executor: { start: async () => ({ done: Promise.resolve({ metadata: { title: "IPC", filename: "ipc.mp4" }, status: { percent_complete: 100 } }) }), runCustom: async () => ({}) } });
  queue.addDownload(task);
  const ipc = fakeIpcMain();
  const services = {
    config: new ConfigStore(dir),
    database: {}, library: {}, subscriptions: { all: () => [] }, queue,
    ytdlp: {}, ffmpeg: {}, installer: {}, subtitles: {}, server: {},
    app: {}, tray: {}, license: {}, licenseWindow: {}, clipboard: {}, system: {}, storage: {},
  };
  registerIpc({ ipcMain: ipc, services, senderFor: () => null });
  for (const channel of ["ytdlp:download", "download:state", "download:pause", "download:resume", "download:cancel", "vesper:clearDownloads", "config:load-quiet", "config:available"]) assert.ok(ipc.handlers.has(channel), channel);
  await task.start();
  const state = await ipc.handlers.get("download:state")({});
  assert.equal(state.length, 1);
  assert.equal(state[0].metadata.title, "IPC");
  const cfg = await ipc.handlers.get("config:load-quiet")({}, "default-configuration");
  assert.ok(cfg.General.output);
  queue.stopManager();
  console.log(JSON.stringify({ ok: true, channels: ipc.handlers.size, download: state[0].metadata.title }, null, 2));
})().catch((error) => { console.error(error); process.exit(1); });
