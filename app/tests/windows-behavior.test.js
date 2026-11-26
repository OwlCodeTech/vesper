"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const { createAuxWindow, openPlayer, openLog } = require("../src/main/platform/windows");

class FakeWebContents {
  constructor() { this.loaded = null; }
  loadFile(file, options) { this.loaded = { file, options }; }
  loadURL(url) { this.loaded = { url }; }
}

class FakeBrowserWindow {
  constructor(options) {
    this.options = options;
    this.webContents = new FakeWebContents();
    this.loadFile = (file, options2) => { this.webContents.loaded = { file, options: options2 }; };
  }
}

test("openPlayer/openLog match original window options and query", () => {
  const created = [];
  const fake = class extends FakeBrowserWindow { constructor(o) { super(o); created.push(this); } };
  openPlayer(fake, "task-1");
  openLog(fake, "task-2");
  assert.equal(created.length, 2);

  const player = created[0];
  assert.equal(player.options.width, 960);
  assert.equal(player.options.height, 600);
  assert.equal(player.options.title, "Vesper Player");
  assert.equal(player.options.autoHideMenuBar, true);
  assert.equal(player.options.frame, false);
  assert.equal(player.options.titleBarStyle, "hidden");
  assert.equal(player.options.fullscreenable, false);
  assert.equal(player.options.webPreferences.devTools, false);
  assert.equal(player.options.webPreferences.nodeIntegration, false);
  assert.equal(player.options.webPreferences.contextIsolation, true);
  assert.equal(player.webContents.loaded.options.query.page, "player");
  assert.equal(player.webContents.loaded.options.query.value, "task-1");

  const log = created[1];
  assert.equal(log.options.width, 1000);
  assert.equal(log.options.height, 510);
  assert.equal(log.options.title, "Vesper Log Viewer");
  assert.equal(log.webContents.loaded.options.query.page, "log");
  assert.equal(log.webContents.loaded.options.query.value, "task-2");
});

test("createAuxWindow always uses the self-written preload", () => {
  const created = [];
  const fake = class extends FakeBrowserWindow { constructor(o) { super(o); created.push(this); } };
  delete process.env.STACHER_RENDERER;
  createAuxWindow(fake, { width: 300 });
  assert.ok(created[0].options.webPreferences.preload.includes("preload"));
  assert.ok(!created[0].options.webPreferences.preload.includes("preload-original"));
});

test("openPlayer forwards a subtitle start time", () => {
  const created = [];
  const fake = class extends FakeBrowserWindow { constructor(o) { super(o); created.push(this); } };
  openPlayer(fake, "task-3", 42.5);
  assert.equal(created[0].webContents.loaded.options.query.start, "42.5");
  openPlayer(fake, "task-4", 0);
  assert.equal(created[1].webContents.loaded.options.query.start, undefined);
});

test("openPlayer restores and persists player window bounds when windowCache is provided", () => {
  const listeners = {};
  const store = { player_x: 120, player_y: 80, player_width: 1080, player_height: 700 };
  const cache = { get: (k, d) => (k in store ? store[k] : d), set: (k, v) => { store[k] = v; } };
  const created = [];
  const fake = class extends FakeBrowserWindow {
    constructor(o) { super(o); created.push(this); }
    on(ev, fn) { listeners[ev] = fn; }
    getBounds() { return { x: 200, y: 140, width: 1120, height: 680 }; }
  };
  openPlayer(fake, "task-5", 0, cache);
  assert.equal(created[0].options.x, 120);
  assert.equal(created[0].options.width, 1080);
  listeners.close();
  assert.equal(store.player_x, 200);
  assert.equal(store.player_width, 1120);
});
