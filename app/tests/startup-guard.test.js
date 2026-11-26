"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { classifyStartupError, runStartup } = require("../src/main/platform/startup-guard");

test("database lock errors become actionable messages", () => {
  const locked = classifyStartupError(new Error("SqliteError: database is locked"));
  assert.equal(locked.code, "DATABASE_LOCKED");
  assert.match(locked.message, /关闭旧/);
  const permission = classifyStartupError(Object.assign(new Error("unable to open database file"), { code: "SQLITE_CANTOPEN" }));
  assert.equal(permission.code, "DATABASE_PERMISSION");
  const native = classifyStartupError(new Error("NODE_MODULE_VERSION 127 vs 141"));
  assert.equal(native.code, "NATIVE_MODULE_MISMATCH");
  const generic = classifyStartupError(new Error("boom"));
  assert.equal(generic.code, "STARTUP_FAILED");
});

test("failed startup reports once, logs, and quits instead of leaking a rejection", async () => {
  const boxes = [];
  const quits = [];
  const logs = [];
  const result = await runStartup(async () => { throw new Error("database is locked"); }, {
    dialog: { showMessageBox: async (options) => boxes.push(options) },
    logger: { write: (...args) => logs.push(args) },
    quit: () => quits.push(true),
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, "DATABASE_LOCKED");
  assert.equal(boxes.length, 1);
  assert.equal(quits.length, 1);
  assert.ok(logs.some((entry) => entry.some((value) => String(value).includes("startup failed"))));
});

test("successful startup does not show a dialog or quit", async () => {
  let ran = false;
  const result = await runStartup(async () => { ran = true; }, {
    dialog: { showMessageBox: async () => { throw new Error("should not open"); } },
    quit: () => { throw new Error("should not quit"); },
  });
  assert.deepEqual(result, { ok: true });
  assert.equal(ran, true);
});
