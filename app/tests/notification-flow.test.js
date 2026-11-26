"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { AppService } = require("../src/main/platform/app-service");

class FakeNotification {
  constructor(options) { FakeNotification.last = this; FakeNotification.created.push(this); this.options = options; this.handlers = new Map(); this.shown = false; }
  on(event, handler) { this.handlers.set(event, handler); return this; }
  show() { this.shown = true; }
  click() { this.handlers.get("click")?.(); }
}
FakeNotification.created = [];

test("notify sends notification with click-to-show primary window", () => {
  FakeNotification.created = [];
  let shown = false;
  const primary = { show() { shown = true; } };
  const app = new AppService({
    dialog: {},
    queue: { downloadQueue: [] },
    app: {},
    browserWindows: { getFocusedWindow: () => null, getAllWindows: () => [primary] },
    Notification: FakeNotification,
  });
  app.setNotifications(true);
  const result = app.notify("Download Added", "Download https://x has been added to the queue.");
  assert.equal(result, undefined);
  assert.equal(FakeNotification.created.length, 1);
  assert.equal(FakeNotification.last.options.title, "Download Added");
  assert.equal(FakeNotification.last.shown, true);
  FakeNotification.last.click();
  assert.equal(shown, true);
});

test("notify skips when notifications disabled", () => {
  FakeNotification.created = [];
  const app = new AppService({
    dialog: {},
    queue: { downloadQueue: [] },
    app: {},
    browserWindows: { getFocusedWindow: () => null, getAllWindows: () => [] },
    Notification: FakeNotification,
  });
  app.setNotifications(false);
  const result = app.notify("Download Added", "body");
  assert.equal(result, undefined);
  assert.equal(FakeNotification.created.length, 0);
});

test("setNotifications keeps primary window reference for click", () => {
  FakeNotification.created = [];
  let shown = false;
  const primary = { show() { shown = true; } };
  const app = new AppService({
    dialog: {},
    queue: { downloadQueue: [] },
    app: {},
    browserWindows: { getFocusedWindow: () => null, getAllWindows: () => [] },
    Notification: FakeNotification,
  });
  app.setNotifications(true, primary);
  app.notify("Title", "Body");
  FakeNotification.last.click();
  assert.equal(shown, true);
});
