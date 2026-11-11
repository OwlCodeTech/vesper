"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { ok, fail, wrap } = require("../src/main/ipc/result");
const { registerIpc } = require("../src/main/ipc");
const { cleanError } = require("../src/renderer/error-codes");

test("ipc result helpers use one shape for success and failure", async () => {
  assert.deepEqual(ok(5), { ok: true, data: 5 });
  assert.deepEqual(fail("E1", "boom", "retry"), { ok: false, error: { code: "E1", message: "boom", hint: "retry" } });
  assert.deepEqual(await wrap(async (x) => x * 2)(3), { ok: true, data: 6 });
  const error = Object.assign(new Error("nope"), { code: "DENIED", hint: "ask" });
  assert.deepEqual(await wrap(() => { throw error; })(), { ok: false, error: { code: "DENIED", message: "nope", hint: "ask" } });
  assert.equal((await wrap(() => { throw new Error("x"); })()).error.code, "INTERNAL");
});

test("ipc domains register each channel once and match the documented channel count", () => {
  const handled = [];
  const syncChannels = [];
  const keys = registerIpc({ ipcMain: { handle: (channel) => handled.push(channel), on: (channel) => syncChannels.push(channel) }, services: {}, senderFor: () => null });
  assert.equal(new Set(handled).size, handled.length);
  assert.deepEqual(keys.sort(), [...handled].sort());
  // 快照来自拆分前的 ipc.js；拆分后通道名必须完全一致（只能新增时同步更新快照）。
  const snapshot = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures-ipc-channels.json"), "utf8"));
  assert.deepEqual([...handled].sort(), snapshot.invoke);
  const report = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "..", "reports", "ipc-all-channels.json"), "utf8"));
  assert.equal(handled.length, report.total);
  assert.deepEqual(syncChannels, ["vesperstorage:getItem"]);
});

test("IPC error prefix is stripped in exactly one place in the renderer", () => {
  assert.equal(cleanError(new Error("Error invoking remote method 'x:y': Error: real reason")), "real reason");
  const dir = path.join(__dirname, "..", "src", "renderer");
  const hits = fs.readdirSync(dir).filter((name) => name.endsWith(".js")).flatMap((name) => (fs.readFileSync(path.join(dir, name), "utf8").match(/Error invoking remote method/g) || []).map(() => name));
  assert.deepEqual(hits, ["error-codes.js"]);
});