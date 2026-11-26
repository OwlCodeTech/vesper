"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { acquireSingleInstanceLock, focusPrimaryWindow, installSingleInstance } = require("../src/main/platform/single-instance");

test("single instance lock is requested and second launches focus the existing window", () => {
  const listeners = {};
  let requested = false;
  const app = {
    requestSingleInstanceLock() { requested = true; return true; },
    on(name, fn) { listeners[name] = fn; },
  };
  const calls = [];
  const win = { isDestroyed: () => false, isMinimized: () => true, restore: () => calls.push("restore"), show: () => calls.push("show"), focus: () => calls.push("focus") };
  const result = installSingleInstance(app, () => win);
  assert.equal(result.acquired, true);
  assert.equal(requested, true);
  listeners["second-instance"]();
  assert.deepEqual(calls, ["restore", "show", "focus"]);
});

test("declined lock and missing window are handled safely", () => {
  const declined = acquireSingleInstanceLock({ requestSingleInstanceLock: () => false });
  assert.deepEqual(declined, { acquired: false, supported: true });
  assert.equal(focusPrimaryWindow(() => null), false);
  assert.equal(focusPrimaryWindow({ isDestroyed: () => true }), false);
});
