"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { LocalServerService } = require("../src/main/server/server");

test("local server exposes health and registered routes", async () => {
  const server = new LocalServerService({ port: 0 });
  server.register("/api/ping", async () => ({ pong: true }));
  const info = await server.start();
  try {
    const health = await fetch(server.url("/api/health"));
    assert.equal(health.status, 200);
    assert.equal((await health.json()).ok, true);
    const ping = await fetch(server.url("/api/ping"), { headers: { Authorization: "Bearer " + server.token } });
    assert.deepEqual(await ping.json(), { pong: true });
    assert.equal(info.port, server.server.address().port);
    const denied = await fetch(server.url("/api/ping"));
    assert.equal(denied.status, 401);
  } finally {
    await server.stop();
  }
});

test("share link generates QR, serves ranged download and honors expiry", async () => {
  const fs = require("fs");
  const os = require("os");
  const path = require("path");
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "stacher-share-")), "sample.txt");
  fs.writeFileSync(file, "0123456789");
  const server = new LocalServerService({ port: 0 });
  const events = [];
  server.on("download", (token, record) => events.push({ token, hits: record.hits }));
  await server.start();
  try {
    const share = await server.shareFile(file, { expiresInMs: 60000, oneShot: false });
    assert.match(share.url, /\/download\/[A-Za-z0-9_-]+$/);
    assert.match(share.qrDataUrl, /^data:image\/png;base64,/);
    const ranged = await fetch(share.url, { headers: { Range: "bytes=2-5" } });
    assert.equal(ranged.status, 206);
    assert.equal(await ranged.text(), "2345");
    assert.equal(events.length, 1);
    assert.equal(server.listShares()[0].hits, 1);
    const invalid = await fetch(share.url, { headers: { Range: "bytes=99-100" } });
    assert.equal(invalid.status, 416);
    assert.equal((await fetch(server.url("/health")).then((r) => r.json())).ok, true);
  } finally { await server.stop(); }
});

test("library sharing respects the enableLocalSharing setting", async () => {
  const fs = require("fs");
  const os = require("os");
  const path = require("path");
  const { DeviceStore, PairingService } = require("../src/main/server/pairing");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-sharing-"));
  const deviceStore = new DeviceStore(path.join(dir, "api_devices.json"));
  const pairing = new PairingService({ deviceStore });
  let enabled = false;
  const library = { getLibraryByPage: () => ({ items: [], total: 0 }) };
  const server = new LocalServerService({ port: 0, deviceStore, pairing, services: { library }, isLibrarySharingEnabled: () => enabled });
  await server.start();
  try {
    const record = pairing.start("Phone", "Test");
    pairing.approveByCode(record.code);
    const token = pairing.poll(record.pairingId).issuedToken;
    const headers = { Authorization: "Bearer " + token };
    const off = await fetch(server.url("/api/v1/library"), { headers });
    assert.equal(off.status, 403);
    assert.equal((await off.json()).error.code, "LIBRARY_SHARING_DISABLED");
    enabled = true;
    const on = await fetch(server.url("/api/v1/library"), { headers });
    assert.equal(on.status, 200);
    assert.equal((await on.json()).data.total, 0);
  } finally {
    await server.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
