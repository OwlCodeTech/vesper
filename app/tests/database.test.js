"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { VesperDatabase, hasSqlite } = require("../src/main/library/database");

test("schema creates core tables and indexes", { skip: !hasSqlite }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-db-"));
  const db = new VesperDatabase({ dir });
  try {
    const tables = db.db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map((row) => row.name);
    for (const name of ["library", "playlist", "tags", "categories", "sprites", "subtitles", "points_of_interest", "meta", "library_settings", "url_detection_patterns"]) assert.ok(tables.includes(name), name);
    assert.ok(tables.includes("playlist_fts") || db.ftsAvailable === false);
    assert.equal(db.ftsAvailable, tables.includes("playlist_fts"));
  } finally {
    db.close();
  }
});

test("playlist insert is paged and searchable", { skip: !hasSqlite }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-db-"));
  const db = new VesperDatabase({ dir });
  try {
    db.db.prepare("INSERT INTO playlist(parentHash,hash,configuration,title,url,filename,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?,?)").run("parent", "hash-1", "default-configuration", "Example Video", "https://example.com/video", "example.mp4", new Date().toISOString(), new Date().toISOString());
    const page = db.getLibrary({ page: 1, pageSize: 10 });
    assert.equal(page.total, 1);
    assert.equal(page.items[0].title, "Example Video");
    const searched = db.getLibrary({ search: "Example" });
    assert.equal(searched.total, 1);
  } finally {
    db.close();
  }
});

test("subtitle language setting hydrates legacy JSON strings and new array values", { skip: !hasSqlite }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-db-langs-"));
  const db = new VesperDatabase({ dir });
  try {
    db.saveLibrarySetting("subtitleIndexLanguages", ["en", "zh"]);
    assert.deepEqual(db.getLibrarySetting("subtitleIndexLanguages").value, ["en", "zh"]);
    db.db.prepare("UPDATE library_settings SET value = ? WHERE setting_key = ?").run('["ja"]', "subtitleIndexLanguages");
    assert.deepEqual(db.getLibrarySetting("subtitleIndexLanguages").value, ["ja"]);
    db.db.prepare("UPDATE library_settings SET value = ? WHERE setting_key = ?").run('["[\\"en\\"]"]', "subtitleIndexLanguages");
    assert.deepEqual(db.getLibrarySetting("subtitleIndexLanguages").value, ["en"]);
  } finally {
    db.close();
  }
});

test("auto thumbnail localization setting defaults to enabled and persists toggles", { skip: !hasSqlite }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-db-thumbs-"));
  const db = new VesperDatabase({ dir });
  try {
    assert.equal(db.getLibrarySetting("autoLocalizeThumbnails").value, true);
    db.saveLibrarySetting("autoLocalizeThumbnails", false);
    assert.equal(db.getLibrarySetting("autoLocalizeThumbnails").value, false);
    db.saveLibrarySetting("autoLocalizeThumbnails", true);
    assert.equal(db.getLibrarySetting("autoLocalizeThumbnails").value, true);
  } finally {
    db.close();
  }
});

test("local sharing setting defaults to enabled and persists toggles", { skip: !hasSqlite }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-db-sharing-"));
  const db = new VesperDatabase({ dir });
  try {
    assert.equal(db.getLibrarySetting("enableLocalSharing").value, true);
    db.saveLibrarySetting("enableLocalSharing", false);
    assert.equal(db.getLibrarySetting("enableLocalSharing").value, false);
    db.saveLibrarySetting("enableLocalSharing", true);
    assert.equal(db.getLibrarySetting("enableLocalSharing").value, true);
  } finally {
    db.close();
  }
});

test("legacy stacher.db is reused so library and tags survive the Vesper rename", { skip: !hasSqlite }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vesper-legacy-db-"));
  const legacy = new VesperDatabase({ dir, fileName: "stacher.db" });
  const now = new Date().toISOString();
  legacy.db.prepare("INSERT INTO playlist(parentHash,hash,configuration,title,url,filename,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?,?)").run("p", "legacy-hash", "default-configuration", "Legacy Video", "https://example.com/v", "legacy.mp4", now, now);
  legacy.db.prepare("INSERT INTO tags(tag) VALUES(?)").run("legacy-tag");
  legacy.close();

  const db = new VesperDatabase({ dir });
  try {
    assert.equal(db.getDatabaseFileName(), "stacher.db");
    assert.equal(db.getLibrary().total, 1);
    assert.equal(db.getLibrary().items[0].title, "Legacy Video");
    assert.ok(db.db.prepare("SELECT tag FROM tags").all().map((row) => row.tag).includes("legacy-tag"));
  } finally {
    db.close();
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test("new Vesper installs create vesper.db", { skip: !hasSqlite }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vesper-new-db-"));
  const db = new VesperDatabase({ dir });
  try {
    assert.equal(db.getDatabaseFileName(), "vesper.db");
  } finally {
    db.close();
  }
  fs.rmSync(dir, { recursive: true, force: true });
});
