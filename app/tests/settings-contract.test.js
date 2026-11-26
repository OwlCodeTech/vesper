"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const SRC = path.join(__dirname, "..", "src");
const renderer = require("./helpers/renderer-source").rendererSource();
const html = fs.readFileSync(path.join(SRC, "renderer", "index.html"), "utf8");
const defaults = JSON.parse(fs.readFileSync(path.join(SRC, "main", "library", "library-settings-defaults.json"), "utf8"));

function controlPairs() {
  const start = renderer.indexOf("const LIBRARY_SETTING_FIELDS = [");
  const end = renderer.indexOf("];", start);
  const block = renderer.slice(start, end);
  return block.split("\n").map((line) => {
    const parts = line.trim().split('"');
    return parts.length >= 4 ? { key: parts[1], id: parts[3] } : null;
  }).filter(Boolean);
}

test("every settings control maps to a default key and an existing input", () => {
  const pairs = controlPairs();
  const keys = new Set(defaults.map((item) => item.setting_key));
  assert.ok(pairs.length >= 14, "expected at least 14 wired settings, found " + pairs.length);
  for (const pair of pairs) {
    assert.ok(keys.has(pair.key), "setting key is missing from defaults: " + pair.key);
    assert.ok(html.includes('id="' + pair.id + '"'), "settings input is missing: " + pair.id);
  }
});

test("every visible media-library setting has code outside the control list", () => {
  const start = renderer.indexOf("const LIBRARY_SETTING_FIELDS = [");
  const end = renderer.indexOf("];", start);
  const block = renderer.slice(start, end);
  const pairs = controlPairs().map((pair) => pair.key);
  const mainSources = fs.readdirSync(path.join(SRC, "main"), { recursive: true })
    .filter((name) => String(name).endsWith(".js"))
    .map((name) => fs.readFileSync(path.join(SRC, "main", String(name)), "utf8"))
    .join("\n");
  const rendererWithoutControls = renderer.replace(block, "");
  const all = mainSources + "\n" + rendererWithoutControls;
  for (const key of pairs) {
    assert.ok(all.includes(key), "setting has no behavior wiring: " + key);
  }
});
