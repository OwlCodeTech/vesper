"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { AppService } = require("../src/main/platform/app-service");

test("quit cancels downloads only after confirmation", async () => {
  let quit = false;
  let cancel = false;
  const service = new AppService({
    dialog: { showMessageBox: async () => ({ response: 0 }) },
    shell: {},
    app: { quit: () => (quit = true) },
    window: {},
    queue: { getQueueLength: () => 1, downloadQueue: [{ state: "downloading" }], cancelAllDownloads: () => (cancel = true) },
    browserWindows: {},
  });
  const result = await service.quit();
  assert.equal(result.ok, true);
  assert.equal(cancel, true);
  assert.equal(quit, true);
});

test("window controls use the focused window", () => {
  let minimized = false;
  let maximized = false;
  const win = { minimize: () => (minimized = true), isMaximized: () => false, maximize: () => (maximized = true) };
  const service = new AppService({ dialog: {}, shell: {}, app: {}, window: {}, queue: {}, browserWindows: { getFocusedWindow: () => win } });
  service.minimize();
  service.maximize();
  assert.equal(minimized, true);
  assert.equal(maximized, true);
});
