"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { registerIpc } = require("../src/main/ipc");
const { ConfigStore } = require("../src/main/config/config-store");

const RENDERER = path.join(__dirname, "..", "src", "renderer");

test("shell.css uses only design tokens and defines 200px/64px collapsible sidebar", () => {
  const css = fs.readFileSync(path.join(RENDERER, "styles", "shell.css"), "utf8");
  assert.deepEqual(css.match(/#[0-9a-fA-F]{3,8}\b/g) || [], []);
  assert.match(css, /width:\s*var\(--sidebar-w\)/);
  assert.match(css, /width:\s*var\(--sidebar-w-compact\)/);
  assert.match(css, /@media \(max-width: 1099px\)/);
  const html = fs.readFileSync(path.join(RENDERER, "index.html"), "utf8");
  assert.match(html, /id="app-sidebar"/);
  assert.match(html, /id="sidebar-toggle"/);
  assert.match(html, /id="sidebar-status"/);
});

test("main index.js configures native titleBarOverlay on Windows and stays under 120 lines", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "src", "main", "index.js"), "utf8");
  assert.match(source, /titleBarOverlay/);
  assert.ok(source.split("\n").length < 120);
});

test("vesper:setTitleBarTheme syncs titleBarOverlay colors across windows", () => {
  const handlers = new Map();
  const calls = [];
  registerIpc({
    ipcMain: { handle: (ch, fn) => handlers.set(ch, fn), on() {} },
    services: {
      browserWindows: {
        getAllWindows: () => [{ isDestroyed: () => false, setTitleBarOverlay: (opts) => calls.push(opts) }],
      },
    },
    senderFor: () => null,
  });
  handlers.get("vesper:setTitleBarTheme")(null, "dark");
  handlers.get("vesper:setTitleBarTheme")(null, "light");
  assert.equal(calls.length, 2);
  assert.equal(calls[0].color, "#181B20");
  assert.equal(calls[1].color, "#FFFFFF");
});

test("config:save writes explicit config name without clobbering another config (BUG-12)", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vesper-config-save-"));
  const store = new ConfigStore(dir);
  store.load("default-configuration");
  store.duplicateConfig("default-configuration", "profile-b");
  const handlers = new Map();
  const sent = [];
  registerIpc({
    ipcMain: { handle: (ch, fn) => handlers.set(ch, fn), on() {} },
    services: {
      config: store,
      browserWindows: { getAllWindows: () => [{ isDestroyed: () => false, webContents: { send: (...a) => sent.push(a) } }] },
    },
    senderFor: () => null,
  });
  store.currentName = "default-configuration";
  const draft = store.load("profile-b");
  draft.General.output.value = "C:\\CustomOut";
  const res = await handlers.get("config:save")(null, "profile-b", draft);
  assert.equal(res.ok, true);
  assert.equal(store.load("profile-b").General.output.value, "C:\\CustomOut");
  assert.notEqual(store.load("default-configuration").General.output.value, "C:\\CustomOut");
  assert.equal(sent.length, 1);
  assert.equal(sent[0][0], "config:updated");
  assert.equal(sent[0][2], "profile-b");
});
