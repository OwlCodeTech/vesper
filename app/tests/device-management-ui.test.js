"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const SRC = path.join(__dirname, "..", "src");
const renderer = fs.readFileSync(path.join(SRC, "renderer", "app.js"), "utf8");
const html = fs.readFileSync(path.join(SRC, "renderer", "index.html"), "utf8");
const css = fs.readFileSync(path.join(SRC, "renderer", "styles.css"), "utf8");

test("settings exposes paired devices with a revoke action", () => {
  assert.match(html, /id="set-paired-devices"/);
  assert.match(html, /id="set-devices-refresh"/);
  assert.match(html, /id="set-devices-status"/);
  assert.match(html, /<h2>手机访问<\/h2>/);
  assert.match(renderer, /runServerTool\("list_devices", \{\}\)/);
  assert.match(renderer, /runServerTool\("revoke_device", \{ deviceId: device\.id \}\)/);
  assert.match(renderer, /loadPairedDevices\(\)\.catch/);
  assert.match(renderer, /await loadPairedDevices\(\)/);
});

test("paired device rows escape user-supplied names and show last access", () => {
  assert.match(renderer, /esc\(device\.name \|\| "未知设备"\)/);
  assert.match(renderer, /formatDeviceTime\(device\.lastUsedAt\)/);
  assert.match(renderer, /撤销后立即失效/);
});

test("paired device list has bounded, readable styling", () => {
  assert.match(css, /\.paired-device\s*\{[^}]*display:\s*flex/);
  assert.match(css, /\.paired-devices\s*\{[^}]*max-height:\s*180px/);
});
