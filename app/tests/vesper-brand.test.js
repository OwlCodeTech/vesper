"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const APP = path.join(__dirname, "..");
const pkg = JSON.parse(fs.readFileSync(path.join(APP, "package.json"), "utf8"));
const html = fs.readFileSync(path.join(APP, "src", "renderer", "index.html"), "utf8");
const tray = fs.readFileSync(path.join(APP, "src", "main", "platform", "tray.js"), "utf8");
const server = fs.readFileSync(path.join(APP, "src", "main", "server", "server.js"), "utf8");
const preload = fs.readFileSync(path.join(APP, "src", "preload", "api.js"), "utf8");
const ipc = require("./helpers/ipc-source").ipcSource();

test("Vesper package identity and visible branding stay consistent", () => {
  assert.equal(pkg.name, "vesper");
  assert.equal(pkg.version, "0.1.0");
  assert.equal(pkg.build.productName, "Vesper");
  assert.equal(pkg.build.appId, "com.vesper.media");
  assert.match(pkg.build.portable.artifactName, /^Vesper-/);
  assert.match(html, /<title>Vesper<\/title>/);
  assert.match(html, /Vesper 0\.1\.0/);
  assert.match(tray, /setToolTip\("Vesper"\)/);
  assert.match(server, /name: "Vesper"/);
});

test("preload and main process use Vesper IPC namespaces", () => {
  const preloadCalls = [...preload.matchAll(/ipcRenderer\.(?:invoke|sendSync|on)\("([^"]+)"/g)].map((match) => match[1]);
  const mainNames = [...ipc.matchAll(/^\s{4}"([^"]+)"/gm)].map((match) => match[1]);
  assert.ok(preloadCalls.length > 0);
  assert.ok(mainNames.length > 0);
  assert.equal(preloadCalls.some((name) => name.startsWith("stacher:") || name.startsWith("stacherstorage:")), false);
  assert.equal(mainNames.some((name) => name.startsWith("stacher:") || name.startsWith("stacherstorage:")), false);
});
