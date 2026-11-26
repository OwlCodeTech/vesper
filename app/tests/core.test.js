"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { DEFAULT_CONFIG, clone, trueUpConfiguration } = require("../src/main/config/config");
const { buildArgs, applySectionTemplate } = require("../src/main/download/args");
const { classify, periodMs, validateImported } = require("../src/main/subscriptions/subscriptions");

test("default configuration is complete", () => {
  assert.equal(Object.keys(DEFAULT_CONFIG).length, 12);
  assert.equal(DEFAULT_CONFIG.General.output.value, "~/Downloads/");
  assert.equal(DEFAULT_CONFIG.Download.retries.value, 10);
});

test("trueUpConfiguration preserves saved values and restores defaults", () => {
  const config = clone(DEFAULT_CONFIG);
  config.General.output.value = "/tmp/out";
  delete config.Download.retries;
  const repaired = trueUpConfiguration(config);
  assert.equal(repaired.General.output.value, "/tmp/out");
  assert.equal(repaired.Download.retries.value, 10);
});

test("buildArgs emits yt-dlp arguments from defaults", () => {
  const result = buildArgs(DEFAULT_CONFIG);
  assert.ok(result.args.includes("--output"));
  assert.ok(result.args.includes("~/Downloads/%(title)s.%(ext)s"));
  assert.ok(!result.args.includes("--retries"));
  const custom = clone(DEFAULT_CONFIG);
  custom.Download.retries.value = 11;
  assert.ok(buildArgs(custom).args.includes("--retries"));
  assert.ok(!result.args.includes("--extract-audio"));
});

test("boolean option toggles its flag", () => {
  const config = clone(DEFAULT_CONFIG);
  config.General["download-type"].value = true;
  const result = buildArgs(config);
  assert.ok(result.args.includes("--extract-audio"));
});

test("section output template is adjusted", () => {
  const out = applySectionTemplate("/tmp/%(title)s.%(ext)s", ["--download-sections"]);
  assert.equal(out, "/tmp/%(title)s (%(section_start)s-%(section_end)s).%(ext)s");
});

test("subscription periods and due states", () => {
  const sub = { interval: 1, intervalUnit: "hours", lastDownload: 0 };
  assert.equal(periodMs(sub), 3600000);
  assert.equal(classify(sub, 3600001, 4), "due");
  assert.equal(classify(sub, 1000000, 4), "stale");
  assert.equal(classify(sub, 1, 4), "uptodate");
});

test("subscription import requires id url name", () => {
  assert.throws(() => validateImported({}), /Invalid file format/);
  assert.throws(() => validateImported([{ id: "x" }]), /Invalid file format/);
  assert.equal(validateImported([{ id: "x", url: "https://example.com", name: "x" }]).length, 1);
});
