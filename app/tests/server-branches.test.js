"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const { registerIpc } = require("../src/main/ipc");
const { LocalServerService } = require("../src/main/server/server");
const { DeviceStore, PairingService } = require("../src/main/server/pairing");

function fakeIpcMain() {
  const handlers = new Map();
  return { handlers, handle(channel, fn) { handlers.set(channel, fn); }, on() {} };
}

function request(port, method, urlPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path: urlPath, headers }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on("error", reject);
    req.end();
  });
}

test("server runTool share + pairing branches behave like original", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-server-branches-"));
  const media = path.join(dir, "clip.mp4");
  fs.writeFileSync(media, Buffer.alloc(4096, 7));
  const deviceStore = new DeviceStore(path.join(dir, "api_devices.json"));
  const pairing = new PairingService({ deviceStore });
  const server = new LocalServerService({ port: 0, deviceStore, pairing });
  const events = [];
  const ipcMain = fakeIpcMain();
  registerIpc({
    ipcMain,
    services: { server, pairing, deviceStore, browserWindows: { getAllWindows: () => [] } },
    senderFor: () => ({ send: (...args) => events.push(args) }),
  });
  const event = { sender: { send: (...args) => events.push(args) } };
  const run = (tool, payload) => ipcMain.handlers.get("server:runTool")(event, tool, payload);

  const started = await run("start_server", 0);
  assert.equal(started.success, true);
  const port = started.data;
  assert.ok(port > 0);

  const health = await request(port, "GET", "/health");
  assert.equal(health.status, 200);

  const shared = await run("qr_send", media);
  assert.equal(shared.success, true);
  assert.ok(shared.data.qrDataUrl.startsWith("data:image/png;base64,"));
  assert.ok(shared.data.expiresAt > Date.now() + 14 * 60 * 1000);
  assert.equal(shared.data.expiresAt < Date.now() + 16 * 60 * 1000, true);
  assert.ok(events.some((entry) => entry[0] === "server:qrCodeGenerated"));

  const download = await request(port, "GET", "/download/" + shared.data.token);
  assert.equal(download.status, 200);
  assert.equal(download.body.length, 4096);
  assert.equal(download.headers["accept-ranges"], "bytes");

  const listShares = await run("list_shares");
  assert.equal(listShares.success, true);
  assert.equal(listShares.data.length, 1);

  const unshared = await run("unshare", shared.data.token);
  assert.equal(unshared.data.removed, true);
  const gone = await request(port, "GET", "/download/" + shared.data.token);
  assert.equal(gone.status, 410);

  const startedPair = pairing.start("Phone", "Safari");
  const pending = await run("list_pending_pairings");
  assert.equal(pending.success, true);
  assert.equal(pending.data.length, 1);
  assert.equal(pending.data[0].code, startedPair.code);
  assert.equal(pending.data[0].issuedToken, undefined);

  const approved = await run("approve_pairing", { code: startedPair.code });
  assert.equal(approved.success, true);
  assert.ok(approved.data.deviceId.startsWith("dev_"));

  const devices = await run("list_devices");
  assert.equal(devices.success, true);
  assert.equal(devices.data.length, 1);
  assert.equal(devices.data[0].tokenHash, undefined);

  const revoked = await run("revoke_device", { deviceId: devices.data[0].id });
  assert.equal(revoked.data.revoked, true);

  const rejectedPair = pairing.start("Tablet", "Chrome");
  const rejected = await run("reject_pairing", { code: rejectedPair.code });
  assert.equal(rejected.data.rejected, true);

  const unknown = await run("does_not_exist", {});
  assert.deepEqual(unknown, { success: false, error: "Unknown tool name" });

  const stopped = await run("stop_server");
  assert.equal(stopped.success, true);
  await server.stop();
  fs.writeFileSync(require("./helpers/report-path").reportPath("server-branches.json"), JSON.stringify({ ok: true, port, shareToken: shared.data.token, devices: devices.data.length }, null, 2));
});
