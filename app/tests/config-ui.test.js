"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const html = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "index.html"), "utf8");
const app = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "app.js"), "utf8");

test("settings expose download configuration management", () => {
  for (const id of ["set-config-select", "set-config-new", "set-config-copy", "set-config-rename", "set-config-delete"]) {
    assert.ok(html.includes('id="' + id + '"'), "missing control " + id);
  }
  for (const action of ["duplicateConfig", "renameConfig", "deleteConfig", "loadAvailableConfigs"]) {
    assert.ok(app.includes(action), "missing action " + action);
  }
  assert.ok(app.includes("默认配置不能删除"));
  assert.ok(app.includes("默认配置不能重命名"));
});
