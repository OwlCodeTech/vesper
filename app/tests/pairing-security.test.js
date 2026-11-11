"use strict";

// 局域网配对安全（报告 T5-07）。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createRateLimiter } = require("../src/main/rate-limit");
const { LocalServerService } = require("../src/main/server");
const { DeviceStore, PairingService } = require("../src/main/pairing");

test("rate limiter allows max hits per window per key", () => {
  let now = 0;
  const allow = createRateLimiter({ windowMs: 1000, max: 3, now: () => now });
  assert.deepEqual([1, 2, 3, 4].map(() => allow("a")), [true, true, true, false]);
  assert.equal(allow("b"), true);
  now = 1500;
  assert.equal(allow("a"), true);
});

test("pairing endpoints return 429 after 10 requests a minute from one IP and record the IP", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vesper-pair-"));
  const deviceStore = new DeviceStore(path.join(dir, "devices.json"));
  const pairing = new PairingService({ deviceStore, maxPending: 100 });
  const server = new LocalServerService({ port: 0, host: "127.0.0.1", deviceStore, pairing, services: {} });
  await server.start();
  const base = "http://127.0.0.1:" + server.server.address().port;
  const post = (route, body) => fetch(base + route, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  try {
    const statuses = [];
    for (let i = 0; i < 11; i++) statuses.push((await post("/api/v1/auth/pair/start", { deviceName: "Phone " + i, deviceModel: "X" })).status);
    assert.deepEqual(statuses.slice(0, 10), Array(10).fill(200));
    assert.equal(statuses[10], 429);
    assert.equal((await post("/api/v1/auth/pair/lookup", { code: "123456" })).status, 429);
    const pending = pairing.listPending();
    assert.equal(pending[0].remoteAddress, "127.0.0.1");
    assert.equal(pending[0].deviceModel, "X");
  } finally {
    await server.stop();
    pairing.clear();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("desktop approval shows device details before approving", () => {
  const app = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "app.js"), "utf8");
  const start = app.indexOf('getElementById("set-pair-approve").onclick');
  const block = app.slice(start, start + 1500);
  assert.match(block, /list_pending_pairings/);
  assert.match(block, /remoteAddress/);
  assert.match(block, /confirmModal/);
});
