"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const html = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "index.html"), "utf8");
const app = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "app.js"), "utf8");
const api = fs.readFileSync(path.join(__dirname, "..", "src", "preload", "api.js"), "utf8");

test("main window exposes minimize, maximize and close controls", () => {
  for (const id of ["win-minimize", "win-maximize", "win-close"]) {
    assert.ok(html.includes('id="' + id + '"'), "missing window control " + id);
  }
  assert.ok(app.includes("window.API.minimizeApp()"));
  assert.ok(app.includes("window.API.maximizeApp()"));
  assert.ok(app.includes("window.API.quitApp()"));
  assert.ok(api.includes('ipcRenderer.invoke("vesper:minimize")'));
  assert.ok(api.includes('ipcRenderer.invoke("vesper:maximize")'));
  assert.ok(api.includes('ipcRenderer.invoke("vesper:quit")'));
});
