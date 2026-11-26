"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const { once } = require("node:events");
const { UpdateService } = require("../src/main/platform/update-service");

test("update checks report a current version and reject invalid release metadata", async () => {
  let release = { version: "0.2.0-rc.1" };
  const server = createServer((_request, response) => response.end(JSON.stringify(release)));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const service = new UpdateService({ version: "0.2.0" });
    const address = "http://127.0.0.1:" + server.address().port;
    assert.deepEqual(await service.check(address), { status: "current", currentVersion: "0.2.0" });
    release = { version: "invalid" };
    await assert.rejects(() => service.check(address), /缺少有效的版本号/);
    release = { version: "0.3.0", downloadUrl: "file:///installer.exe" };
    await assert.rejects(() => service.check(address), /HTTP 或 HTTPS/);
  } finally {
    server.close();
    await once(server, "close");
  }
});
