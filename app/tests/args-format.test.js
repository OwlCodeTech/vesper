"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { buildArgs } = require("../src/main/download/args");
const { clone, DEFAULT_CONFIG } = require("../src/main/config/config");

function argsFor(mutate) {
  const config = clone(DEFAULT_CONFIG);
  if (mutate) mutate(config);
  return { config, result: buildArgs(config) };
}

test("default config emits --format (requires_config uses capitalized group name)", () => {
  const { result } = argsFor();
  assert.ok(result.args.includes("--format"), "expected --format in " + JSON.stringify(result.args));
  assert.equal(result.args[result.args.indexOf("--format") + 1], "bestvideo*+bestaudio/best");
});

test("audio-only mode switches to audio format and drops video format", () => {
  const { result } = argsFor((config) => { config.General["download-type"].value = true; });
  assert.ok(result.args.includes("--extract-audio"));
  assert.ok(result.args.includes("--audio-format"));
  const value = result.args[result.args.indexOf("--audio-format") + 1];
  assert.equal(value, "best");
});

test("output template is not duplicated when value already has %(ext)s", () => {
  const { result } = argsFor((config) => { config.General.output.value = "D:/tmp/%(title)s.%(ext)s"; });
  const output = result.args[result.args.indexOf("--output") + 1];
  assert.equal(output, "D:/tmp/%(title)s.%(ext)s");
  assert.equal(output.split("%(ext)s").length - 1, 1, "template must appear exactly once: " + output);
});

test("output directory without template appends default filename template", () => {
  const { result } = argsFor((config) => { config.General.output.value = "D:/tmp/"; });
  const output = result.args[result.args.indexOf("--output") + 1];
  assert.equal(output, "D:/tmp/%(title)s.%(ext)s");
});

test("requires_config mismatch disables option", () => {
  const { result } = argsFor((config) => { config.General["download-format"].requires_config_value = true; });
  assert.ok(!result.args.includes("--format"));
});

test("ignore_value suppresses option", () => {
  const { result } = argsFor((config) => {
    config.General["download-format"].value = "Disabled";
    config.General["download-format"].ignore_value = "Disabled";
  });
  assert.ok(!result.args.includes("--format"));
});

test("metadata args mirror include_in_metadata_fetch flags", () => {
  const { result } = argsFor();
  assert.ok(result.metadata_args.includes("--output"));
  assert.ok(!result.metadata_args.includes("--format"), "download-format has include_in_metadata_fetch=false");
});

test("output directory without trailing separator gets one before the template", () => {
  const { result } = argsFor((config) => { config.General.output.value = "D:/tmp"; });
  const output = result.args[result.args.indexOf("--output") + 1];
  assert.match(output, /^D:\/tmp[\\/]%\(title\)s\.%\(ext\)s$/, output);
});

test("output directory with trailing separator keeps single separator", () => {
  const { result } = argsFor((config) => { config.General.output.value = "D:/tmp/"; });
  const output = result.args[result.args.indexOf("--output") + 1];
  assert.equal(output, "D:/tmp/%(title)s.%(ext)s");
});
