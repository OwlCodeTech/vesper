"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const app = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "app.js"), "utf8");
const api = fs.readFileSync(path.join(__dirname, "..", "src", "preload", "api.js"), "utf8");
const service = fs.readFileSync(path.join(__dirname, "..", "src", "main", "app-service.js"), "utf8");

test("library detail exposes technical metadata and file actions", () => {
  for (const label of ["分辨率", "视频编码", "音频编码", "码率", "容器"]) assert.ok(app.includes('"' + label + '"'));
  assert.ok(app.includes('add("外部播放器"'));
  assert.ok(app.includes('add("复制路径"'));
  assert.ok(api.includes('ipcRenderer.invoke("vesper:copyText"'));
  assert.ok(service.includes("copyText(value)"));
});
