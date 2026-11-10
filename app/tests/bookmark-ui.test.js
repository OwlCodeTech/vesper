"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const app = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "app.js"), "utf8");
const preload = fs.readFileSync(path.join(__dirname, "..", "src", "preload", "api.js"), "utf8");
const ipc = fs.readFileSync(path.join(__dirname, "..", "src", "main", "ipc.js"), "utf8");

test("bookmark UI supports time input, playback seek and deletion", () => {
  assert.ok(app.includes('id="mark-time"'));
  assert.ok(app.includes("t_ms: Math.max(0, seconds) * 1000"));
  assert.ok(app.includes("window.API.openPlayer({ hash: item.hash, start: t })"));
  assert.ok(app.includes("window.API.deletePointOfInterest({ id: mark.id, playlist_id: item.id })"));
  assert.ok(preload.includes("deletePointOfInterest"));
  assert.ok(ipc.includes('"db:deletePointOfInterest"'));
});

test("detail view shows explicit empty states and preserves note line breaks", () => {
  assert.ok(app.includes("无标签"));
  assert.ok(app.includes("无分类"));
  assert.ok(app.includes('class="detail-notes"'));
  const css = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "styles.css"), "utf8");
  assert.ok(css.includes(".detail-notes") && css.includes("white-space: pre-wrap"));
});
