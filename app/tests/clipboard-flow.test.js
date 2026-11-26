"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { ClipboardUrlWatcher } = require("../src/main/platform/system");

test("clipboard watcher sends URL and clears, ignores non-URLs", async () => {
  let text = "not a url";
  const cleared = [];
  const sent = [];
  const watcher = new ClipboardUrlWatcher({
    readText: () => text,
    clear: () => { cleared.push(text); text = ""; },
    intervalMs: 5,
    onUrl: (url) => sent.push(url),
  });
  watcher.start();
  await new Promise((r) => setTimeout(r, 15));
  text = "hello world";
  await new Promise((r) => setTimeout(r, 15));
  text = "https://youtube.com/watch?v=abc";
  await new Promise((r) => setTimeout(r, 20));
  watcher.stop();
  assert.deepEqual(sent, ["https://youtube.com/watch?v=abc"]);
  assert.equal(cleared.length, 2);
  assert.equal(watcher.isRunning(), false);
});

test("clipboard start clears existing clipboard like original", async () => {
  let text = "https://example.com/old";
  let cleared = 0;
  const watcher = new ClipboardUrlWatcher({ readText: () => text, clear: () => { cleared++; text = ""; }, intervalMs: 50, onUrl: () => {} });
  watcher.start();
  watcher.stop();
  assert.equal(cleared, 1);
});
