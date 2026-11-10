"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const html = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "index.html"), "utf8");
const app = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "app.js"), "utf8");

test("tool results expose open, folder and reuse actions", () => {
  for (const id of ["tool-result-open", "tool-result-folder", "tool-result-reuse"]) {
    assert.ok(html.includes('id="' + id + '"'), "missing action " + id);
  }
  assert.ok(app.includes("state.tool.output = output"));
  assert.ok(app.includes("resultActions.classList.remove(\"hidden\")"));
  assert.ok(app.includes("setToolFile(state.tool.output)"));
});
