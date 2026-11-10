"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { registerIpc } = require("../src/main/ipc");

function fakeIpcMain() {
  const handlers = new Map();
  return { handlers, handle(c, f) { handlers.set(c, f); }, on() {} };
}

function sender(events) {
  return {
    send(...args) { events.push(args); },
    startDrag(payload) { events.push(["startDrag", payload]); },
  };
}

function build() {
  const events = [];
  const ipcMain = fakeIpcMain();
  registerIpc({
    ipcMain,
    services: { browserWindows: { getAllWindows: () => [] }, queue: { downloadQueue: [] }, app: {}, storage: { setItem() {}, removeItem() {}, clear() {} } },
    senderFor: (event) => event.sender,
  });
  return { ipcMain, events };
}

test("drag start filters empty entries and passes first file", () => {
  const ctx = build();
  const events = [];
  ctx.ipcMain.handlers.get("vesper:onDragStart")({ sender: sender(events) }, ["C:/a.mp4", "", null], "data:image/png;base64,xxx");
  const drag = events.find((entry) => entry[0] === "startDrag");
  assert.ok(drag, "startDrag should be called");
  assert.equal(drag[1].file, "C:/a.mp4");
  assert.deepEqual(drag[1].files, ["C:/a.mp4"]);
  assert.ok(drag[1].icon, "icon should be set (thumbnail or fallback logo)");
  assert.ok(typeof drag[1].icon === "string" || drag[1].icon);
});

test("drag start with no valid files does not call startDrag", () => {
  const ctx = build();
  const events = [];
  ctx.ipcMain.handlers.get("vesper:onDragStart")({ sender: sender(events) }, ["", null], null);
  assert.equal(events.find((entry) => entry[0] === "startDrag"), undefined);
});

test("notifications toggle returns enabled state", async () => {
  const ctx = build();
  const events = [];
  const app = {
    setNotifications: (enabled, primary) => ({ enabled: Boolean(enabled) }),
    setPowerSaveBlocker: (enabled) => ({ enabled: false }),
  };
  const ipcMain2 = fakeIpcMain();
  registerIpc({ ipcMain: ipcMain2, services: { browserWindows: { getAllWindows: () => [] }, app }, senderFor: (e) => e.sender });
  const result = await ipcMain2.handlers.get("vesper:notifications")({ sender: sender(events) }, true);
  assert.equal(result.enabled, true);
  const off = await ipcMain2.handlers.get("vesper:notifications")({ sender: sender(events) }, false);
  assert.equal(off.enabled, false);
  const blocker = await ipcMain2.handlers.get("vesper:powerSaveBlocker")({ sender: sender(events) }, true);
  assert.ok(blocker !== undefined);
});
