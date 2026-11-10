"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("events");
const { UpdateService } = require("../src/main/update-service");

test("update service checks and quits for install", () => {
  const updater = new EventEmitter();
  updater.feed = null;
  updater.checks = 0;
  updater.setFeedURL = ({ url }) => { updater.feed = url; };
  updater.checkForUpdates = () => { updater.checks += 1; };
  let install = false;
  updater.quitAndInstall = () => { install = true; };
  const service = new UpdateService({ app: { isPackaged: true, quit() {} }, autoUpdater: updater, isPackaged: true, updateUrl: "https://updates.example/api" });
  const result = service.init();
  assert.equal(result.available, true);
  assert.equal(updater.feed, "https://updates.example/api");
  assert.equal(updater.checks, 1);
  assert.deepEqual(service.quitAndInstall(), { ok: true });
  assert.equal(install, true);
  service.stop();
});
