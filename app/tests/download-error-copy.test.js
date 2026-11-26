"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const app = require("./helpers/renderer-source").rendererSource();

test("failed downloads expose a copyable diagnostic action", () => {
  assert.match(app, /if \(displayState === "error"\) \{[\s\S]*?label: "复制错误",\s*icon: "copy",\s*onClick: async/);
  assert.ok(app.includes("errorDetail"));
  assert.ok(app.includes("window.API.copyText"));
  assert.ok(app.includes("错误信息已复制"));
});
