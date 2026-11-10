"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("events");
const path = require("path");
const { UpdateService } = require("../src/main/update-service");

function fakeUpdater() {
  const updater = new EventEmitter();
  updater.feed = null;
  updater.checks = 0;
  updater.setFeedURL = ({ url }) => { updater.feed = url; };
  updater.checkForUpdates = () => { updater.checks += 1; };
  updater.quitAndInstall = () => { updater.installed = true; };
  return updater;
}

test("update service matches original check cadence and event fan-out", async () => {
  const updater = fakeUpdater();
  const broadcasts = [];
  const service = new UpdateService({
    app: { isPackaged: true, on() {}, quit() {} },
    autoUpdater: updater,
    isPackaged: true,
    version: "7.1.13",
    updateUrl: "https://updates.example.invalid/" + process.platform + "/" + process.arch + "/7.1.13",
    initialRecheckMs: 30,
    checkIntervalMs: 100000,
    onDownloaded: () => broadcasts.push("downloaded"),
  });
  const result = service.init();
  assert.equal(result.available, true);
  assert.equal(updater.feed, "https://updates.example.invalid/" + process.platform + "/" + process.arch + "/7.1.13");
  assert.equal(updater.checks, 1);
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.equal(updater.checks, 2);
  updater.emit("update-available");
  updater.emit("update-downloaded");
  updater.emit("update-not-available");
  assert.deepEqual(broadcasts, ["downloaded"]);
  assert.deepEqual(service.quitAndInstall(), { ok: true });
  assert.equal(updater.installed, true);
  service.stop();
});

test("squirrel install event creates shortcut and quits", () => {
  const calls = [];
  const originalArgv = process.argv;
  try {
    process.argv = ["electron.exe", "--squirrel-install"];
    const service = new UpdateService({
      app: { isPackaged: true, quit() {} },
      autoUpdater: null,
      isPackaged: true,
      spawn: (exe, args) => { calls.push({ exe, args }); return { unref() {} }; },
    });
    const handled = service.handleSquirrelEvent();
    assert.equal(handled, true);
    assert.equal(calls.length, 1);
    assert.equal(path.basename(calls[0].exe), "Update.exe");
    assert.deepEqual(calls[0].args[0], "--createShortcut");
  } finally {
    process.argv = originalArgv;
  }
});

test("update service stays offline when no update source is configured", () => {
  const updater = fakeUpdater();
  const service = new UpdateService({ app: { isPackaged: true, on() {} }, autoUpdater: updater, isPackaged: true, version: "7.1.13" });
  assert.deepEqual(service.init(), { available: false, reason: "no update source configured" });
  assert.equal(updater.checks, 0);
  assert.equal(updater.feed, null);
});
