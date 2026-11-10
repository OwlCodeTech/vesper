"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createApi } = require("../src/preload/api");

function fakeIpc() {
  return {
    calls: [],
    listeners: new Map(),
    invoke(channel, ...args) { this.calls.push([channel, ...args]); return Promise.resolve({ channel, args }); },
    on(channel, cb) { this.listeners.set(channel, cb); },
  };
}

test("preload API exposes expanded channel surface", async () => {
  const ipc = fakeIpc();
  const api = createApi(ipc);
  await api.fetchFormats("https://example.com");
  await api.getSubscriptions();
  await api.getAllURLDetectionPatterns();
  await api.startServer();
  assert.deepEqual(ipc.calls[0].slice(0, 2), ["ytdlp:formats", "https://example.com"]);
  assert.ok(ipc.calls.some((c) => c[0] === "subscription:get"));
  assert.ok(ipc.calls.some((c) => c[0] === "db:getAllURLDetectionPatterns"));
  assert.equal(api.openLicenseKeyWindow, undefined);
  assert.ok(!ipc.calls.some((c) => String(c[0]).startsWith("license:")));
  assert.ok(ipc.calls.some((c) => c[0] === "server:runTool" && c[1] === "start_server"));
  assert.ok(Object.keys(api).length >= 60);
});
