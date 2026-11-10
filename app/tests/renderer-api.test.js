"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

test("renderer only calls methods exposed by the preload API", () => {
  const renderer = fs.readFileSync(path.join(__dirname, "../src/renderer/app.js"), "utf8");
  const preload = fs.readFileSync(path.join(__dirname, "../src/preload/api.js"), "utf8");
  const rendererCalls = [...renderer.matchAll(/window\.API\.([A-Za-z0-9_]+)/g)].map((match) => match[1]);
  const exposed = new Set([...preload.matchAll(/^\s*([A-Za-z0-9_]+):/gm)].map((match) => match[1]));
  assert.ok(rendererCalls.length > 0);
  assert.deepEqual(rendererCalls.filter((name) => !exposed.has(name)), []);
});
