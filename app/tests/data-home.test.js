"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { resolveDataHome, hasLibraryDatabase } = require("../src/main/storage/data-home");

function home() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "vesper-home-"));
}

test("environment paths take precedence over legacy discovery", () => {
  const root = home();
  const env = { VESPER_DATA: path.join(root, "custom"), STACHER_REVERSE_DATA: path.join(root, "old") };
  assert.equal(resolveDataHome({ home: root, env }).dir, env.VESPER_DATA);
  assert.equal(resolveDataHome({ home: root, env: { STACHER_REVERSE_DATA: env.STACHER_REVERSE_DATA } }).source, "legacy-env");
  fs.rmSync(root, { recursive: true, force: true });
});

test("a legacy database wins over an empty Vesper directory", () => {
  const root = home();
  fs.mkdirSync(path.join(root, ".vesper"), { recursive: true });
  fs.mkdirSync(path.join(root, ".stacher", "storage"), { recursive: true });
  fs.writeFileSync(path.join(root, ".stacher", "storage", "stacher.db"), "legacy");
  const result = resolveDataHome({ home: root, env: {} });
  assert.equal(result.dir, path.join(root, ".stacher"));
  assert.equal(result.source, "legacy-database");
  assert.equal(hasLibraryDatabase(result.dir), true);
  fs.rmSync(root, { recursive: true, force: true });
});

test("a Vesper database is preferred and new installs use Vesper home", () => {
  const root = home();
  fs.mkdirSync(path.join(root, ".vesper", "storage"), { recursive: true });
  fs.writeFileSync(path.join(root, ".vesper", "storage", "vesper.db"), "vesper");
  fs.mkdirSync(path.join(root, ".stacher", "storage"), { recursive: true });
  fs.writeFileSync(path.join(root, ".stacher", "storage", "stacher.db"), "legacy");
  assert.equal(resolveDataHome({ home: root, env: {} }).dir, path.join(root, ".vesper"));
  fs.rmSync(root, { recursive: true, force: true });
  const empty = home();
  const result = resolveDataHome({ home: empty, env: {} });
  assert.equal(result.dir, path.join(empty, ".vesper"));
  assert.equal(result.source, "new-install");
  fs.rmSync(empty, { recursive: true, force: true });
});

test("a populated legacy database beats an empty Vesper database", () => {
  const root = home();
  const { VesperDatabase, hasSqlite } = require("../src/main/library/database");
  if (!hasSqlite) return;
  const vesperDir = path.join(root, ".vesper", "storage");
  const legacyDir = path.join(root, ".stacher", "storage");
  fs.mkdirSync(vesperDir, { recursive: true });
  fs.mkdirSync(legacyDir, { recursive: true });
  new VesperDatabase({ dir: vesperDir, fileName: "vesper.db" }).close();
  const legacy = new VesperDatabase({ dir: legacyDir, fileName: "stacher.db" });
  const now = new Date().toISOString();
  legacy.db.prepare("INSERT INTO playlist(parentHash,hash,configuration,title,url,filename,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?,?)").run("p", "legacy-data", "default-configuration", "Legacy Data", "https://example.com/legacy", "legacy.mp4", now, now);
  legacy.db.prepare("INSERT INTO tags(tag) VALUES(?)").run("legacy-tag");
  legacy.close();
  const result = resolveDataHome({ home: root, env: {} });
  assert.equal(result.dir, path.join(root, ".stacher"));
  assert.equal(result.source, "legacy-richer-database");
  fs.rmSync(root, { recursive: true, force: true });
});
