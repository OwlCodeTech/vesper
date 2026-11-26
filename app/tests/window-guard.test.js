"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { EventEmitter } = require("events");
const { guardWebContents, isAppPage } = require("../src/main/platform/window-guard");

function fakeContents() {
  const contents = new EventEmitter();
  contents.setWindowOpenHandler = (fn) => { contents.openHandler = fn; };
  return contents;
}

test("window guard denies new windows and sends web links to the system browser", async () => {
  const opened = [];
  const contents = fakeContents();
  guardWebContents(contents, { openExternal: (url) => opened.push(url) });
  assert.deepEqual(contents.openHandler({ url: "https://example.com/a" }), { action: "deny" });
  assert.deepEqual(contents.openHandler({ url: "file:///C:/Windows/win.ini" }), { action: "deny" });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(opened, ["https://example.com/a"]);
});

test("window guard blocks in-page navigation away from the app page", () => {
  const opened = [];
  const contents = fakeContents();
  guardWebContents(contents, { openExternal: (url) => opened.push(url) });
  let prevented = 0;
  const event = () => ({ preventDefault: () => { prevented += 1; } });
  contents.emit("will-navigate", event(), "file:///F:/app/src/renderer/index.html?page=player&value=1");
  assert.equal(prevented, 0);
  contents.emit("will-navigate", event(), "https://evil.example/");
  contents.emit("will-navigate", event(), "file:///C:/Users/x/secret.txt");
  contents.emit("will-attach-webview", event());
  assert.equal(prevented, 3);
  assert.equal(isAppPage("file:///C:/x/renderer/index.html"), true);
  assert.equal(isAppPage("local:///docs/changelog.html"), false);
});

test("renderer page declares a CSP without unsafe-eval or inline scripts", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "index.html"), "utf8");
  const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1] || "";
  assert.match(csp, /script-src 'self'(;|$)/);
  assert.doesNotMatch(csp, /unsafe-eval/);
  assert.match(csp, /object-src 'none'/);
  assert.doesNotMatch(html, /<script>(?!<\/script>)/);
  assert.doesNotMatch(html, /\son[a-z]+="/);
});

test("main process installs the window guard", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "src", "main", "index.js"), "utf8");
  assert.match(source, /installWindowGuard\(app/);
});