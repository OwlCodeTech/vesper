"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { buildArgs } = require("../src/main/download/args");
const { clone, DEFAULT_CONFIG } = require("../src/main/config/config");

function argsFor(mutate) {
  const config = clone(DEFAULT_CONFIG);
  if (mutate) mutate(config);
  return buildArgs(config).args;
}

test("subtitle options activate dependents (metadata.download-subs casing)", () => {
  const args = argsFor((config) => {
    config.Metadata["download-subs"].value = true;
    config.Metadata["subs-language"].value = "en,zh";
    config.Metadata["convert-subs"].value = "srt";
  });
  assert.ok(args.includes("--write-sub"), JSON.stringify(args));
  assert.equal(args[args.indexOf("--sub-lang") + 1], "en,zh", JSON.stringify(args));
  assert.equal(args[args.indexOf("--convert-subs") + 1], "srt");
});

test("subtitle dependents stay disabled when download-subs is off", () => {
  const args = argsFor();
  assert.ok(!args.includes("--write-sub"));
  assert.ok(!args.includes("--sub-lang"));
  assert.ok(!args.includes("--embed-subs"));
  assert.ok(!args.includes("--convert-subs"));
});

test("auto subtitles flag is independent", () => {
  const args = argsFor((config) => { config.Metadata["write-auto-subs"].value = true; });
  assert.ok(args.includes("--write-auto-subs"));
  assert.ok(!args.includes("--write-sub"));
});

test("sponsorblock master flag and dependents", () => {
  const args = argsFor((config) => {
    config.Sponsorblock["enable-sponsorblock"].value = true;
    config.Sponsorblock["sponsorblock-mark"].value = "sponsor";
    config.Sponsorblock["sponsorblock-remove"].value = "intro,outro";
  });
  assert.ok(args.includes("--sponsorblock-mark"));
  assert.equal(args[args.indexOf("--sponsorblock-mark") + 1], "sponsor");
  assert.equal(args[args.indexOf("--sponsorblock-remove") + 1], "intro,outro");
  assert.ok(!args.includes("--sponsorblock-api"), "default API matches ignore_value and must be omitted");
});

test("sponsorblock dependents disabled when master off", () => {
  const args = argsFor();
  assert.ok(!args.includes("--sponsorblock-mark"));
  assert.ok(!args.includes("--sponsorblock-remove"));
  assert.ok(!args.includes("--sponsorblock-api"));
  assert.ok(!args.includes("--sponsorblock"));
});

test("postprocessing thumbnails/chapters flags", () => {
  const args = argsFor((config) => {
    config.Postprocessing["embed-thumbnail"].value = true;
    config.Postprocessing["embed-chapters"].value = true;
    config.Metadata["write-thumbnail"].value = true;
  });
  assert.ok(args.includes("--embed-thumbnail"));
  assert.ok(args.includes("--embed-chapters"));
  assert.ok(args.includes("--write-thumbnail"));
});

test("Disabled selection values are suppressed", () => {
  const args = argsFor((config) => {
    config.Postprocessing["convert-thumbnails"].value = "Disabled";
    config.Metadata["download-subs"].value = true;
    config.Metadata["convert-subs"].value = "Disabled";
    config.Metadata["subs-language"].value = "all";
  });
  assert.ok(!args.includes("--convert-thumbnails"), JSON.stringify(args));
  assert.ok(args.includes("--write-sub"));
  assert.ok(!args.includes("--sub-lang"), "default 'all' matches ignore_value and must be omitted");
});
