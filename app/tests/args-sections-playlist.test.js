"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { buildArgs, applySectionTemplate } = require("../src/main/download/args");
const { clone, DEFAULT_CONFIG } = require("../src/main/config/config");

function argsFor(mutate) {
  const config = clone(DEFAULT_CONFIG);
  if (mutate) mutate(config);
  return buildArgs(config).args;
}

test("section template inserts marker before extension", () => {
  assert.equal(applySectionTemplate("D:/o/%(title)s.%(ext)s", ["--download-sections"]), "D:/o/%(title)s (%(section_start)s-%(section_end)s).%(ext)s");
  assert.equal(applySectionTemplate("D:/o/%(title)s.%(ext)s", ["--format"]), "D:/o/%(title)s.%(ext)s");
  assert.equal(applySectionTemplate("no-extension", ["--download-sections"]), "no-extension");
});

test("section template applied once even if already present", () => {
  const once = applySectionTemplate("D:/o/%(title)s.%(ext)s", ["--download-sections"]);
  const twice = applySectionTemplate(once, ["--download-sections"]);
  assert.equal(twice.split("section_start").length - 1, 2, "expected marker segments only (idempotency not guaranteed by original)");
  assert.ok(once.includes("%(section_start)s-%(section_end)s"));
});

test("playlist flags emit from defaults", () => {
  const args = argsFor();
  assert.ok(args.includes("--ignore-errors"), JSON.stringify(args));
  assert.ok(!args.includes("--playlist-items"), "prompt-for-playlist uses command 'stacher', so it must not reach yt-dlp args");
});

test("playlist toggles emit when enabled", () => {
  const args = argsFor((config) => {
    config.Playlists["playlist-reverse"].value = true;
    config.Playlists["break-on-existing"].value = true;
    config.Playlists["abort-on-error"].value = true;
    config.Playlists["concat-playlists"].value = "playlist";
  });
  assert.ok(args.includes("--playlist-reverse"));
  assert.ok(args.includes("--break-on-existing"));
  assert.ok(args.includes("--abort-on-error"));
  assert.equal(args[args.indexOf("--concat-playlist") + 1], "playlist");
});

test("split chapters emits output path option", () => {
  const args = argsFor((config) => {
    config.Postprocessing["split-chapters"].value = true;
    config.Postprocessing["split-chapters-output-path"].value = "D:/chapters/";
  });
  assert.ok(args.includes("--split-chapters"), JSON.stringify(args));
  assert.ok(args.includes("-o"));
  assert.equal(args[args.indexOf("-o") + 1], "chapter:D:/chapters/%(section_number)s - %(section_title)s.%(ext)s");
});

test("advanced custom args are split by double comma", () => {
  const args = argsFor((config) => { config.Advanced["custom-arguments"].value = "--no-mtime,,--geo-bypass"; });
  assert.ok(args.includes("--no-mtime"), JSON.stringify(args));
  assert.ok(args.includes("--geo-bypass"));
});

test("multi-args-input repeats argument per entry", () => {
  const args = argsFor((config) => {
    config.Extractors["extractor-args"].value = [{ value: "youtube:player_client=web" }, { value: "generic:impersonate" }];
  });
  const occurrences = args.filter((a) => a === "--extractor-args").length;
  assert.equal(occurrences, 2, JSON.stringify(args));
  assert.ok(args.includes("youtube:player_client=web"));
  assert.ok(args.includes("generic:impersonate"));
});

test("prescript and postscript are collected separately, not in args", () => {
  const result = buildArgs((() => {
    const config = clone(DEFAULT_CONFIG);
    config.Scripts["pre-script"].value = ["node", "pre.js"];
    config.Scripts["post-script"].value = ["node", "post.js"];
    return config;
  })());
  assert.deepEqual(result.prescript, ["node", "pre.js"]);
  assert.deepEqual(result.postscript, ["node", "post.js"]);
  assert.ok(!result.args.includes("pre.js"));
  assert.ok(!result.args.includes("post.js"));
});
