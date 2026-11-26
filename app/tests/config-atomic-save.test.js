"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { ConfigStore } = require("../src/main/config/config-store");

test("configuration saves atomically when the store backend is unavailable", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vesper-config-atomic-"));
  const store = new ConfigStore(dir, { Conf: null });
  try {
    const value = store.load("default-configuration");
    value.General.output = "D:/media";
    store.save("default-configuration", value);
    const file = path.join(dir, "default-configuration.stacfg");
    assert.ok(fs.existsSync(file));
    assert.equal(store.load("default-configuration").General.output, "D:/media");
    assert.equal(fs.readdirSync(dir).some((name) => name.endsWith(".tmp")), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("save failures are surfaced instead of silently succeeding", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vesper-config-fail-"));
  const filePath = path.join(dir, "default-configuration.stacfg");
  fs.mkdirSync(filePath);
  const store = new ConfigStore(dir, { Conf: null });
  try {
    assert.throws(() => store.save("default-configuration", { a: 1 }), /配置保存失败/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
