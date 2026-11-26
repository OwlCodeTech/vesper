"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("events");
const { TrayController } = require("../src/main/platform/tray");

class FakeTray extends EventEmitter {
  constructor(image) { super(); this.image = image; this.destroyed = false; }
  setToolTip(value) { this.tooltip = value; }
  setImage(image) { this.image = image; }
  popUpContextMenu(menu) { this.menu = menu; }
  destroy() { this.destroyed = true; }
}

test("tray lifecycle creates and removes icon", () => {
  let created = 0;
  const fakeWindow = { hide() {}, destroy() {}, isVisible() { return true; } };
  const controller = new TrayController({
    Tray: FakeTray,
    Menu: { buildFromTemplate: (template) => template },
    nativeImage: { createFromPath: (p) => ({ p }) },
    app: { quit() {} },
    browserWindows: { getAllWindows: () => [] },
    primaryWindow: { show() {}, focus() {} },
    trayPath: "tray-icons",
    iconPath: "icon.ico",
    createWindow: () => { created += 1; return fakeWindow; },
  });
  controller.createTrayIcon();
  assert.ok(controller.tray instanceof FakeTray);
  assert.equal(controller.tray.image.p, "icon.ico");
  controller.setTrayIcon(true);
  assert.equal(controller.tray.image.p, controller.inProgressIconPath);
  controller.setTrayIcon(false);
  assert.equal(controller.tray.image.p, "icon.ico");
  assert.equal(created, 1);
  controller.removeTrayIcon();
  assert.equal(controller.tray, null);
  assert.equal(fakeWindow.destroyed, undefined);
});
