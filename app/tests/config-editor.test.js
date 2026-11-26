"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const vm = require("vm");
const defaultConfig = require("../src/shared/default-config.json");
const labels = require("../src/shared/config-labels.zh-CN.json");
const rendererLabels = require("../src/renderer/config-labels.zh-CN");
const editor = require("../src/renderer/pages/config-editor");
const { ConfigStore } = require("../src/main/config/config-store");
const configIpc = require("../src/main/ipc/config");

test("config-labels.zh-CN.json covers every group and all 108 fields in default-config.json", () => {
  let count = 0;
  for (const [group, fields] of Object.entries(defaultConfig)) {
    assert.ok(labels.groups[group], "missing Chinese group label for " + group);
    for (const key of Object.keys(fields)) {
      count++;
      assert.ok(labels.fields[group + "." + key], "missing Chinese field label for " + group + "." + key);
    }
  }
  assert.equal(count, 108);
});

test("validateConfigDraft enforces key-set integrity and numeric min/max bounds", () => {
  const valid = JSON.parse(JSON.stringify(defaultConfig));
  assert.equal(editor.validateConfigDraft(valid, defaultConfig).ok, true);

  const extraKey = JSON.parse(JSON.stringify(defaultConfig));
  extraKey.General.injected = { value: 1 };
  assert.equal(editor.validateConfigDraft(extraKey, defaultConfig).ok, false);

  const outOfRange = JSON.parse(JSON.stringify(defaultConfig));
  outOfRange.General["audio-quality"].value = 99;
  assert.equal(editor.validateConfigDraft(outOfRange, defaultConfig).ok, false);
});

test("summarizeConfig produces concise output path and format summary for video and audio", () => {
  const cfg = JSON.parse(JSON.stringify(defaultConfig));
  cfg.General.output.value = "D:\\Videos";
  const videoSum = editor.summarizeConfig(cfg, "default-configuration");
  assert.equal(videoSum.displayName, "默认配置");
  assert.equal(videoSum.outputDir, "D:\\Videos");
  assert.equal(videoSum.isAudioOnly, false);
  assert.ok(videoSum.formatLabel.length > 0);

  cfg.General["download-type"].value = true;
  cfg.General["download-audio-format"].value = "flac";
  const audioSum = editor.summarizeConfig(cfg, "music");
  assert.equal(audioSum.displayName, "music");
  assert.equal(audioSum.isAudioOnly, true);
  assert.match(audioSum.formatLabel, /FLAC/);
});

test("saving edited config preserves exact key set and persists output directory", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vesper-cfg-roundtrip-"));
  const store = new ConfigStore(dir);
  const loaded = store.load("default-configuration");
  loaded.General.output.value = path.join(dir, "CustomDownloads");
  store.save("default-configuration", loaded);
  const reloaded = store.load("default-configuration");
  assert.equal(reloaded.General.output.value, path.join(dir, "CustomDownloads"));
  assert.equal(editor.validateConfigDraft(reloaded, defaultConfig).ok, true);
});

test("renderer config-labels.zh-CN.js stays identical to shared JSON for file:// loading", () => {
  assert.deepEqual(rendererLabels, labels);
});

test("applyFormatOverride replaces --format/-f arguments without mutating other flags", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "pages", "downloads.js"), "utf8");
  const sandbox = { window: { VesperPages: {} }, document: {}, CSS: { escape: (x) => x } };
  vm.runInNewContext(src, sandbox);
  const { applyFormatOverride } = sandbox.window.VesperDownloadHelpers;
  const base = ["-f", "best", "--no-playlist", "--format=mp4", "-f=720", "--embed-subs"];
  assert.deepEqual(Array.from(applyFormatOverride(base, "")), base);
  const overridden = Array.from(applyFormatOverride(base, "bv*[height<=720]+ba/b[height<=720]"));
  assert.deepEqual(overridden, ["--no-playlist", "--embed-subs", "--format", "bv*[height<=720]+ba/b[height<=720]"]);
});

test("config:save writes explicitly to named config even when currentName differs (BUG-12)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vesper-cfg-bug12-"));
  const store = new ConfigStore(dir);
  store.duplicateConfig("default-configuration", "profile-b");
  store.currentName = "profile-b";
  const handlers = configIpc({ services: { config: store, browserWindows: { getAllWindows: () => [] } } });
  const editedDefault = store.load("default-configuration");
  editedDefault.General.output.value = path.join(dir, "OnlyDefault");
  const res = handlers["config:save"]({}, "default-configuration", editedDefault);
  assert.equal(res.ok, true);
  assert.equal(store.load("default-configuration").General.output.value, path.join(dir, "OnlyDefault"));
  assert.notEqual(store.load("profile-b").General.output.value, path.join(dir, "OnlyDefault"));
});
