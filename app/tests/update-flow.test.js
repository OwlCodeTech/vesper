"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const { createServer } = require("node:http");
const { once } = require("node:events");
const { UpdateService } = require("../src/main/platform/update-service");

test("update service requests a release only on demand and returns the newer version and download page", async () => {
  const requests = [];
  const server = createServer((request, response) => {
    requests.push(request.url);
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ version: "v0.10.0", downloadUrl: "./download" }));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const base = "http://127.0.0.1:" + server.address().port;
    const service = new UpdateService({ app: { getVersion: () => "0.9.0" } });
    assert.deepEqual(requests, []);
    assert.deepEqual(await service.check(base + "/releases/latest.json"), {
      status: "available",
      version: "0.10.0",
      currentVersion: "0.9.0",
      downloadUrl: base + "/releases/download",
    });
    assert.deepEqual(requests, ["/releases/latest.json"]);
  } finally {
    server.close();
    await once(server, "close");
  }
});

test("squirrel install event creates shortcut and quits", () => {
  const calls = [];
  const originalArgv = process.argv;
  try {
    process.argv = ["electron.exe", "--squirrel-install"];
    const service = new UpdateService({
      app: { isPackaged: true, quit() {} },
      autoUpdater: null,
      isPackaged: true,
      spawn: (exe, args) => { calls.push({ exe, args }); return { unref() {} }; },
    });
    const handled = service.handleSquirrelEvent();
    assert.equal(handled, true);
    assert.equal(calls.length, 1);
    assert.equal(path.basename(calls[0].exe), "Update.exe");
    assert.deepEqual(calls[0].args[0], "--createShortcut");
  } finally {
    process.argv = originalArgv;
  }
});

test("update service stays offline when no update source is configured", async () => {
  const service = new UpdateService({ version: "0.1.0" });
  assert.deepEqual(await service.check(" "), { status: "unconfigured", currentVersion: "0.1.0" });
  await assert.rejects(() => service.check("file:///releases/latest.json"), /HTTP 或 HTTPS/);
});
