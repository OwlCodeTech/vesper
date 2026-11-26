"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const SRC = path.join(__dirname, "..", "src");
const SKIP_DIRS = new Set(["node_modules", ".git"]);
const TEXT_EXT = new Set([".js", ".mjs", ".cjs", ".json", ".html", ".css", ".sql", ".md", ".txt"]);

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (!/bak/i.test(entry.name) && TEXT_EXT.has(path.extname(entry.name).toLowerCase())) out.push(full);
  }
  return out;
}

const files = walk(SRC);

test("shipped source has no paid-version gating", () => {
  const forbidden = [
    "requiresPremium",
    "requiresPatron",
    "requiresTrial",
    "isPremium",
    "isPatron",
    "licenseManager",
    "license-window",
    "license:activate",
    "license:get",
    "license:openKeyWindow",
    "openKeyWindow",
  ];
  const findings = [];
  for (const file of files) {
    const text = fs.readFileSync(file, "utf8");
    for (const token of forbidden) {
      if (text.includes(token)) findings.push({ file: path.relative(SRC, file), token });
    }
  }
  assert.deepEqual(findings, []);
});

test("shipped source never references original author servers", () => {
  const hosts = ["stacher.io", "patreon.com", "changelog.stacher", "ffmpeg.stacher", "yt-dlp.stacher"];
  const findings = [];
  for (const file of files) {
    const text = fs.readFileSync(file, "utf8").toLowerCase();
    for (const host of hosts) {
      if (text.includes(host)) findings.push({ file: path.relative(SRC, file), host });
    }
  }
  assert.deepEqual(findings, []);
});

test("media library modules contain no network egress", () => {
  const modules = [
    "library/library-repository.js",
    "library/library-query.js",
    "library/database.js",
    "library/media-importer.js",
    "media/media-tools.js",
  ];
  for (const name of modules) {
    const text = fs.readFileSync(path.join(SRC, "main", name), "utf8");
    assert.equal(/\bfetch\s*\(/.test(text), false, name + " must not call fetch");
    assert.equal(/https?:\/\//i.test(text), false, name + " must not contain remote urls");
  }
});

test("local library API uses device pairing auth instead of paid checks", () => {
  const server = fs.readFileSync(path.join(SRC, "main", "server", "server.js"), "utf8");
  assert.equal(server.includes("isPremium"), false);
  assert.equal(server.includes("402"), false);
  assert.match(server, /code: "UNAUTHORIZED"/);
});
