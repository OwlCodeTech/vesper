"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("events");
const { registerIpc } = require("../src/main/ipc");
const { YtDlpMetadataService } = require("../src/main/ytdlp-service");

function fakeIpc() {
  const handlers = new Map();
  return { handlers, handle(c, f) { handlers.set(c, f); }, on() {} };
}

test("ytdlp:update sends --update branch@tag like original", async () => {
  let captured = null;
  const service = new YtDlpMetadataService({ binary: "fake-ytdlp" });
  service.spawn = (bin, args) => {
    captured = args;
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    setTimeout(() => { child.stdout.emit("data", Buffer.from("Updated\n")); child.emit("close", 0); }, 5);
    return child;
  };
  const ipc = fakeIpc();
  registerIpc({ ipcMain: ipc, services: { ytdlp: service, browserWindows: { getAllWindows: () => [] } }, senderFor: (e) => e.sender });
  await ipc.handlers.get("ytdlp:update")({}, "nightly", "latest");
  assert.deepEqual(captured, ["--update", "nightly@latest"]);
});

test("ytdlp:version passes --ffmpeg-location when provided", async () => {
  let captured = null;
  const service = new YtDlpMetadataService({ binary: "fake-ytdlp" });
  service.spawn = (bin, args) => {
    captured = args;
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    setTimeout(() => child.emit("close", 0), 5);
    return child;
  };
  const ipc = fakeIpc();
  registerIpc({ ipcMain: ipc, services: { ytdlp: service, browserWindows: { getAllWindows: () => [] } }, senderFor: (e) => e.sender });
  await ipc.handlers.get("ytdlp:version")({}, "C:/ffmpeg");
  assert.ok(captured.includes("--verbose"));
  assert.equal(captured[captured.indexOf("--ffmpeg-location") + 1], "C:/ffmpeg");
});

test("ytdlp:formats uses -F with no-warnings and metadata args", async () => {
  let captured = null;
  const service = new YtDlpMetadataService({ binary: "fake-ytdlp" });
  service.spawn = (bin, args) => {
    captured = args;
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    setTimeout(() => child.emit("close", 0), 5);
    return child;
  };
  const ipc = fakeIpc();
  registerIpc({ ipcMain: ipc, services: { ytdlp: service, browserWindows: { getAllWindows: () => [] } }, senderFor: (e) => e.sender });
  await ipc.handlers.get("ytdlp:formats")({}, "https://example.com/v", ["--cookies-from-browser", "chrome"]);
  assert.deepEqual(captured, ["https://example.com/v", "-F", "--no-warnings", "--cookies-from-browser", "chrome"]);
});
