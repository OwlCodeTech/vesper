"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { restoreSystemPreferences, parseStoredBool, parseStoredConcurrency } = require("../src/main/bootstrap/services");
const { AppService } = require("../src/main/platform/app-service");

test("restoreSystemPreferences restores defaults when storage is empty", () => {
  const calls = { max: null, notif: null, sleep: null, clipStart: 0, clipStop: 0 };
  const powerSave = { enabled: false };
  const prefs = restoreSystemPreferences({
    storageGet: () => null,
    queue: { setMaxConcurrentDownloads: (v) => { calls.max = v; } },
    appService: {
      setNotifications: (v) => { calls.notif = v; },
      setPowerSaveBlocker: (v) => { calls.sleep = v; },
    },
    clipboard: { start: () => { calls.clipStart += 1; }, stop: () => { calls.clipStop += 1; } },
    powerSave,
  });
  assert.deepEqual(prefs, {
    maxConcurrent: 3,
    notificationsEnabled: false,
    preventSleep: true,
    clipboardEnabled: false,
    closeToTray: false,
  });
  assert.equal(calls.max, 3);
  assert.equal(calls.notif, false);
  assert.equal(calls.sleep, true);
  assert.equal(powerSave.enabled, true);
  assert.equal(calls.clipStart, 0);
  assert.equal(calls.clipStop, 1);
});

test("restoreSystemPreferences applies stored overrides and clamps concurrency", () => {
  const map = {
    "vesper-max-concurrent": "99",
    "vesper-notifications": "1",
    "vesper-prevent-sleep": "0",
    "vesper-clipboard-watcher": "true",
    "vesper-close-to-tray": "1",
  };
  let clipStarted = false;
  let maxValue = 0;
  let notifValue = false;
  let sleepValue = true;
  const prefs = restoreSystemPreferences({
    storageGet: (key) => (key in map ? map[key] : null),
    queue: { setMaxConcurrentDownloads: (v) => { maxValue = v; } },
    appService: {
      setNotifications: (v) => { notifValue = v; },
      setPowerSaveBlocker: (v) => { sleepValue = v; },
    },
    clipboard: { start: () => { clipStarted = true; }, stop: () => { clipStarted = false; } },
    powerSave: { enabled: true },
  });
  assert.equal(prefs.maxConcurrent, 10);
  assert.equal(maxValue, 10);
  assert.equal(notifValue, true);
  assert.equal(sleepValue, false);
  assert.equal(clipStarted, true);
  assert.equal(prefs.closeToTray, true);
  assert.equal(parseStoredConcurrency("0", 3), 1);
  assert.equal(parseStoredBool("false", true), false);
});

test("AppService.close minimizes to tray when closeToTray is enabled", () => {
  let minimized = false;
  let quitCalled = false;
  const mainWin = { isDestroyed: () => false };
  const service = new AppService({
    dialog: {},
    shell: {},
    app: { quit: () => { quitCalled = true; } },
    window: {},
    queue: { downloadQueue: [] },
    browserWindows: { getFocusedWindow: () => mainWin, getAllWindows: () => [mainWin] },
    shouldCloseToTray: () => true,
    minimizeToTray: () => { minimized = true; },
  });
  const res = service.close();
  assert.equal(res.minimizedToTray, true);
  assert.equal(minimized, true);
  assert.equal(quitCalled, false);
});

test("settings UI wires all 5 system controls and subtitle reindex controls", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "index.html"), "utf8");
  const settingsJs = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "pages", "settings-preferences.js"), "utf8");
  for (const id of [
    "set-max-concurrent",
    "set-notifications",
    "set-clipboard-watch",
    "set-close-to-tray",
    "set-prevent-sleep",
    "set-reindex-subtitles",
    "set-reindex-cancel",
    "set-reindex-status",
  ]) {
    assert.ok(html.includes('id="' + id + '"'), "missing control in index.html: " + id);
    assert.ok(settingsJs.includes(id), "missing wiring in settings-preferences.js: " + id);
  }
  assert.ok(settingsJs.includes("reindexSubtitlesForLibrary"));
  assert.ok(settingsJs.includes("onSubtitleReindexProgress"));
  assert.ok(settingsJs.includes("cancelReindexSubtitles"));
});
