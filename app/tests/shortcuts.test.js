"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { resolveShortcut } = require("../src/renderer/shortcuts");

test("keyboard shortcuts cover views, add download, logs and close", () => {
  assert.equal(resolveShortcut({ key: "1", ctrlKey: true }), "view-downloads");
  assert.equal(resolveShortcut({ key: "3", metaKey: true }), "view-library");
  assert.equal(resolveShortcut({ key: "5", ctrlKey: true }), "view-settings");
  assert.equal(resolveShortcut({ key: "l", ctrlKey: true }), "focus-url");
  assert.equal(resolveShortcut({ key: "Enter", ctrlKey: true }), "submit-url");
  assert.equal(resolveShortcut({ key: "l", ctrlKey: true, shiftKey: true }), "open-last-log");
  assert.equal(resolveShortcut({ key: "Escape" }), "close");
  assert.equal(resolveShortcut({ key: "f", ctrlKey: true }), "focus-library-search");
  assert.equal(resolveShortcut({ key: "a", ctrlKey: true }), "select-page");
  assert.equal(resolveShortcut({ key: "x", ctrlKey: true }), null);
});
