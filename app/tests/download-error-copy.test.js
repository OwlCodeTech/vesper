"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const app = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "app.js"), "utf8");

test("failed downloads expose a copyable diagnostic action", () => {
  assert.ok(app.includes('add("复制错误"'));
  assert.ok(app.includes("errorDetail"));
  assert.ok(app.includes("window.API.copyText"));
  assert.ok(app.includes("错误信息已复制"));
});
