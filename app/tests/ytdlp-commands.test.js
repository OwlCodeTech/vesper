"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("events");
const { registerIpc } = require("../src/main/ipc");
const { YtDlpMetadataService } = require("../src/main/download/ytdlp-service");

function fakeIpc() {
  const handlers = new Map();
  return { handlers, handle(c, f) { handlers.set(c, f); }, on() {} };
}

test("overlapping metadata commands keep their output separate", async () => {
  const children = [];
  const service = new YtDlpMetadataService({ spawn: () => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    children.push(child);
    return child;
  } });
  const first = service.execute(["first"]);
  const second = service.execute(["second"]);
  children[0].stdout.emit("data", Buffer.from("first stdout"));
  children[1].stderr.emit("data", Buffer.from("second stderr"));
  children[1].emit("close", 0);
  children[0].emit("close", 0);
  assert.deepEqual(await first, ["first stdout"]);
  assert.deepEqual(await second, ["second stderr"]);
});

test("ytdlp:update uses --update-to CHANNEL@TAG when a channel is given", async () => {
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
  // yt-dlp 的 --update 不接受参数，指定渠道必须用 --update-to。
  assert.deepEqual(captured, ["--update-to", "nightly@latest", "--encoding", "utf-8"]);
  await ipc.handlers.get("ytdlp:update")({});
  assert.deepEqual(captured, ["--update", "--encoding", "utf-8"]);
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
  assert.deepEqual(captured, ["https://example.com/v", "-F", "--no-warnings", "--cookies-from-browser", "chrome", "--encoding", "utf-8"]);
});
