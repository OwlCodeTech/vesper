"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { ConfigStore } = require("../src/main/config/config-store");

test("configuration names are validated before creating files", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vesper-config-name-"));
  const store = new ConfigStore(dir);
  try {
    assert.throws(() => store.duplicate("default-configuration", ""), /不能为空/);
    assert.throws(() => store.duplicate("default-configuration", "   "), /不能为空/);
    assert.throws(() => store.duplicate("default-configuration", "default-configuration"), /默认配置名/);
    assert.throws(() => store.duplicate("default-configuration", "bad/name"), /不能包含/);
    assert.throws(() => store.duplicate("default-configuration", "x".repeat(101)), /100/);
    assert.equal(store.duplicate("default-configuration", "safe-name"), true);
    assert.ok(store.list().includes("safe-name"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("rename protects default config and existing targets", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vesper-config-rename-"));
  const store = new ConfigStore(dir);
  try {
    assert.throws(() => store.rename("default-configuration", "other"), /不能重命名/);
    store.duplicate("default-configuration", "first");
    store.duplicate("default-configuration", "second");
    assert.throws(() => store.rename("first", "second"), /已存在/);
    assert.throws(() => store.rename("missing", "new"), /不存在/);
    assert.equal(store.rename("first", "renamed"), true);
    assert.ok(store.list().includes("renamed"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
