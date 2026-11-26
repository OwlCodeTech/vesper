"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const { DeviceStore, PairingService } = require("../src/main/server/pairing");
const { LocalServerService } = require("../src/main/server/server");

function tempStore() {
  return new DeviceStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "stacher-dev-")), "api_devices.json"));
}

test("pairing issues a device token only after approval", () => {
  const store = tempStore();
  const pairing = new PairingService({ deviceStore: store });
  const record = pairing.start("Pixel 9", "Android");
  assert.match(record.code, /^\d{6}$/);
  assert.equal(pairing.listPending().length, 1);
  assert.equal(pairing.poll(record.pairingId).status, "pending");
  const approved = pairing.approveByCode(record.code);
  assert.match(approved.deviceId, /^dev_/);
  const polled = pairing.poll(record.pairingId);
  assert.equal(polled.status, "approved");
  assert.ok(polled.issuedToken.length > 20);
  assert.equal(store.findByToken(polled.issuedToken).id, approved.deviceId);
  assert.throws(() => pairing.poll(record.pairingId), /Unknown or expired pairing/);
});

test("pairing rejects and expires; devices can be revoked", () => {
  const store = tempStore();
  const pairing = new PairingService({ deviceStore: store });
  const a = pairing.start("A", "model");
  assert.equal(pairing.rejectByCode(a.code), true);
  assert.equal(pairing.listPending().length, 0);
  const b = pairing.start("B", "model");
  b.expiresAt = Date.now() - 1;
  assert.equal(pairing.listPending().length, 0);
  const c = pairing.start("C", "model");
  const approved = pairing.approveByCode(c.code);
  assert.equal(store.list().length, 1);
  assert.equal(store.revoke(approved.deviceId), true);
  assert.equal(store.list().length, 0);
  assert.equal(store.revoke(approved.deviceId), false);
});

test("paired mobile devices can access the library without a license", async () => {
  const store = tempStore();
  const pairing = new PairingService({ deviceStore: store });
  const library = {
    getLibraryByPage: () => ({ results: [{ hash: "h1", title: "Video" }], total_count: 1, total_pages: 1, current_page: 1 }),
    getAllTags: () => ["tag1"],
    getAllCategories: () => ["cat1"],
    getLibraryItem: (hash) => hash === "h1" ? { id: 1, hash: "h1", title: "Video", filename: path.join(__dirname, "..", "..", "test-media", "sample-5s.mp4"), thumbnail: null } : null,
    getPointsOfInterestForPlaylist: () => [{ id: 1, title: "Start" }],
  };
  const server = new LocalServerService({ port: 0, deviceStore: store, pairing, services: { library } });
  await server.start();
  try {
    const meta = await fetch(server.url("/api/v1/meta")).then((r) => r.json());
    assert.equal(meta.data.capabilities.pairing, true);
    const start = await fetch(server.url("/api/v1/auth/pair/start"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ deviceName: "Phone", deviceModel: "Android" }) }).then((r) => r.json());
    assert.equal(start.data.code.length, 6);
    const unauthorized = await fetch(server.url("/api/v1/library"));
    assert.equal(unauthorized.status, 401);
    pairing.approveByCode(start.data.code);
    const poll = await fetch(server.url("/api/v1/auth/pair/poll"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pairingId: start.data.pairingId }) }).then((r) => r.json());
    assert.equal(poll.data.status, "approved");
    const auth = { Authorization: "Bearer " + poll.data.token };
    const lib = await fetch(server.url("/api/v1/library?page=1&pageSize=50"), { headers: auth }).then((r) => r.json());
    assert.equal(lib.data.total_count, 1);
    assert.equal((await fetch(server.url("/api/v1/tags"), { headers: auth }).then((r) => r.json())).data[0], "tag1");
    assert.equal((await fetch(server.url("/api/v1/library/h1"), { headers: auth }).then((r) => r.json())).data.title, "Video");
    assert.equal((await fetch(server.url("/api/v1/library/h1/poi"), { headers: auth }).then((r) => r.json())).data[0].title, "Start");
    const stream = await fetch(server.url("/api/v1/media/h1/stream"), { headers: { ...auth, Range: "bytes=0-9" } });
    assert.equal(stream.status, 206);
    assert.equal((await stream.arrayBuffer()).byteLength, 10);
    const revoke = await fetch(server.url("/api/v1/auth/revoke"), { method: "POST", headers: auth }).then((r) => r.json());
    assert.equal(revoke.data.revoked, true);
    assert.equal((await fetch(server.url("/api/v1/library"), { headers: auth })).status, 401);
  } finally { await server.stop(); }
});

test("approved pairing remains pollable long enough for the phone", () => {
  const store = tempStore();
  const pairing = new PairingService({ deviceStore: store });
  const record = pairing.start("Phone", "Android");
  const approved = pairing.approveByCode(record.code);
  const later = Date.now() + 2 * 60 * 1000;
  // 模拟手机两分钟后才轮询
  const pending = pairing.pending.get(record.pairingId);
  assert.ok(pending.expiresAt > later);
  const polled = pairing.poll(record.pairingId);
  assert.equal(polled.status, "approved");
  assert.equal(polled.issuedDeviceId, approved.deviceId);
});
