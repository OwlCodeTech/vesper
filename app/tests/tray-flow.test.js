"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { TrayController } = require("../src/main/platform/tray");
const { TrayService } = require("../src/main/platform/tray-service");

class FakeWindow {
  constructor() { this.visible = true; this.focused = false; this.destroyed = false; }
  show() { this.visible = true; }
  hide() { this.visible = false; }
  focus() { this.focused = true; }
  destroy() { this.destroyed = true; }
}

class FakeTray {
  constructor(image) { this.image = image; this.tooltip = null; this.handlers = new Map(); this.destroyed = false; }
  setToolTip(value) { this.tooltip = value; }
  on(event, handler) { this.handlers.set(event, handler); }
  popUpContextMenu(menu) { this.lastMenu = menu; }
  destroy() { this.destroyed = true; }
}

test("tray create/hide/show/remove lifecycle matches original behavior", () => {
  const created = [];
  const windows = [];
  const primary = new FakeWindow();
  const controller = new TrayController({
    Tray: class { constructor(image) { created.push(image); return new FakeTray(image); } },
    Menu: { buildFromTemplate: (template) => ({ template }) },
    nativeImage: { createFromPath: (p) => ({ path: p }) },
    app: {},
    browserWindows: { getAllWindows: () => windows },
    primaryWindow: { show() { primary.show(); }, focus() { primary.focus(); } },
    iconPath: "stache.ico",
    createWindow: () => { const w = new FakeWindow(); windows.push(w); return w; },
  });
  const service = new TrayService({ tray: controller, app: {}, browserWindows: { getAllWindows: () => windows } });

  const created1 = service.create();
  assert.deepEqual(created1, { ok: true });
  assert.equal(created.length, 1);
  assert.equal(controller.tray.tooltip, "Vesper");

  const hidden = [new FakeWindow(), new FakeWindow()];
  windows.length = 0;
  windows.push(...hidden);
  service.minToTray();
  assert.equal(controller.minimized, true);
  assert.ok(hidden.every((w) => !w.visible));

  service.showApp();
  assert.equal(controller.minimized, false);
  assert.ok(primary.focused === true || primary.visible === true);

  const removed = service.remove();
  assert.deepEqual(removed, { ok: true });
  assert.equal(controller.tray, null);
});

test("tray right-click pops context menu", () => {
  let trayInstance = null;
  const controller = new TrayController({
    Tray: class { constructor() { trayInstance = new FakeTray("img"); return trayInstance; } },
    Menu: { buildFromTemplate: (template) => ({ template }) },
    nativeImage: { createFromPath: (p) => p },
    app: {},
    browserWindows: { getAllWindows: () => [] },
    iconPath: "stache.ico",
  });
  controller.createTrayIcon();
  trayInstance.handlers.get("right-click")();
  assert.ok(trayInstance.lastMenu);
  assert.equal(trayInstance.lastMenu.template.length, 2);
});
