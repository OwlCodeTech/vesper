"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { VesperDatabase, hasSqlite } = require("../src/main/library/database");
const { LibraryRepository } = require("../src/main/library/library-repository");

test("library repository updates tags/categories and filters", { skip: !hasSqlite }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-lib-"));
  const db = new VesperDatabase({ dir });
  try {
    const now = new Date().toISOString();
    db.db.prepare("INSERT INTO playlist(parentHash,hash,configuration,title,url,filename,uploader,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?,?,?)").run("parent", "h1", "default-configuration", "Demo", "https://x", "demo.mp4", "Uploader", now, now);
    const repo = new LibraryRepository(db);
    const updated = repo.updateLibraryItem({ hash: "h1", tags: ["music"], categories: ["live"], is_favorite: 1, file_metadata: { codec: "h264" } });
    assert.deepEqual(updated.tags, ["music"]);
    assert.deepEqual(updated.categories, ["live"]);
    assert.equal(updated.is_favorite, 1);
    const page = repo.getLibraryByPage({ search: "tag:music Demo", filters: { favorite: true } });
    assert.equal(page.total, 1);
    assert.equal(repo.getAllTags()[0], "music");
    assert.equal(repo.getAllCategories()[0], "live");
  } finally { db.close(); }
});

test("points of interest and subtitles are queryable", { skip: !hasSqlite }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-lib-"));
  const db = new VesperDatabase({ dir });
  try {
    const now = new Date().toISOString();
    const insert = db.db.prepare("INSERT INTO playlist(parentHash,hash,configuration,title,url,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?)").run("p", "h2", "default-configuration", "Video", "https://v", now, now);
    const playlistId = Number(insert.lastInsertRowid);
    const repo = new LibraryRepository(db);
    repo.addOrUpdatePointOfInterest({ playlist_id: playlistId, t_ms: 1000, type: "bookmark", title: "Start", payload: { color: "red" }, source: "user", visibility: 1 });
    db.db.prepare("INSERT INTO subtitles(playlist_id,asset_hash,lang,source,format,cues_json,plain_text,createdAt) VALUES(?,?,?,?,?,?,?,?)").run(playlistId, "h2", "en", "manual", "vtt", "[]", "hello", now);
    const poi = repo.getPointsOfInterestForPlaylist(playlistId);
    assert.equal(poi[0].payload.color, "red");
    assert.equal(repo.getSubtitleTracksForPlaylist(playlistId)[0].lang, "en");
    assert.equal(repo.getMetricsCounts().withBookmarks, 1);
  } finally { db.close(); }
});

test("grouped library queries and URL patterns", { skip: !hasSqlite }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-lib-"));
  const db = new VesperDatabase({ dir });
  try {
    const now = new Date().toISOString();
    db.db.prepare("INSERT INTO playlist(parentHash,hash,configuration,title,url,uploader,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?,?)").run("parent", "h3", "default-configuration", "Grouped", "https://g", "Uploader", now, now);
    const repo = new LibraryRepository(db);
    const grouped = repo.getLibraryGroupedByPage("default-configuration", "uploader", 1, 10);
    assert.equal(grouped.total_groups, 1);
    assert.equal(grouped.groups[0].key, "Uploader");
    assert.equal(grouped.groups[0].count, 1);
    assert.equal(grouped.groups[0].groupBy, "uploader");
    assert.equal(repo.getItemsForGroup("default-configuration", "uploader", "Uploader").length, 1);
    const id = repo.saveURLDetectionPattern({ label: "Video", pattern: "https://video", configuration_name: "default-configuration" });
    assert.equal(repo.getAllURLDetectionPatterns()[0].label, "Video");
    repo.reorderURLDetectionPatterns([id]);
    assert.equal(repo.deleteURLDetectionPattern(id), 1);
  } finally { db.close(); }
});

test("info json is read from media filename", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-info-"));
  const file = path.join(dir, "video.mp4");
  fs.writeFileSync(file.replace(/\.[^.]+$/, "") + ".info.json", JSON.stringify({ title: "Info" }));
  const repo = Object.create(LibraryRepository.prototype);
  assert.equal(repo.getInfoJson(file).title, "Info");
});


test("import file creates a library row", { skip: !hasSqlite }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-import-"));
  const db = new VesperDatabase({ dir });
  try {
    const repo = new LibraryRepository(db);
    const row = repo.importFileToLibrary({ hash: "import-1", url: "file:///video.mp4", title: "Imported", filename: "/video.mp4" });
    assert.equal(row.title, "Imported");
    assert.equal(row.filename, "/video.mp4");
  } finally { db.close(); }
});

test("library query accepts an array of configuration names", { skip: !hasSqlite }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-lib-config-array-"));
  const db = new VesperDatabase({ dir });
  try {
    const now = new Date().toISOString();
    db.db.prepare("INSERT INTO playlist(parentHash,hash,configuration,title,url,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?)").run("p", "cfg-1", "cfg-a", "A", "https://a", now, now);
    db.db.prepare("INSERT INTO playlist(parentHash,hash,configuration,title,url,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?)").run("p", "cfg-2", "cfg-b", "B", "https://b", now, now);
    const repo = new LibraryRepository(db);
    const page = repo.getLibraryByPage({ configuration: ["cfg-a", "cfg-b"], page: 1, pageSize: 10 });
    assert.equal(page.total, 2);
    assert.equal(repo.getLibraryByPage({ configuration: ["cfg-a"], page: 1, pageSize: 10 }).total, 1);
  } finally { db.close(); }
});
 
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stacher-parent-')); 
test("playlist children share a parent hash", { skip: !hasSqlite }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-parent-"));
  const db = new VesperDatabase({ dir });
  try {
    const repo = new LibraryRepository(db);
    const parent = "parent-hash";
    repo.upsertLibraryItem({ hash: "child-1", parentHash: parent, url: "file:///one.mp4", title: "One", filename: "/one.mp4", playlist_index: 1 });
    repo.upsertLibraryItem({ hash: "child-2", parentHash: parent, url: "file:///two.mp4", title: "Two", filename: "/two.mp4", playlist_index: 2 });
    const rows = db.db.prepare("SELECT hash, parentHash, playlist_index FROM playlist ORDER BY playlist_index").all();
    assert.equal(rows.length, 2);
    assert.equal(rows[0].parentHash, parent);
    assert.equal(rows[1].parentHash, parent);
    assert.equal(rows[0].playlist_index, 1);
    assert.equal(rows[1].playlist_index, 2);
    const grouped = repo.getLibraryGroupedByPage("default-configuration", "playlist", 1, 10);
    assert.equal(grouped.total_groups, 1);
    assert.equal(grouped.groups[0].key, parent);
    assert.equal(grouped.groups[0].count, 2);
  } finally { db.close(); }
});


test("library source filters distinguish downloads, local imports and derived results", { skip: !hasSqlite }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-lib-source-"));
  const db = new VesperDatabase({ dir });
  try {
    const now = new Date().toISOString();
    const insert = db.db.prepare("INSERT INTO playlist(parentHash,hash,configuration,title,url,filename,source_hash,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?,?,?)");
    insert.run("p1", "download", "default-configuration", "Downloaded", "https://example.com/v", "a.mp4", null, now, now);
    insert.run("p2", "local", "default-configuration", "Local", "file:///tmp/b.mp4", "b.mp4", null, now, now);
    insert.run("p3", "derived", "default-configuration", "Derived", "https://example.com/v-derived", "c.mp4", "download", now, now);
    const repo = new LibraryRepository(db);
    assert.equal(repo.getLibraryByPage({ filters: { source: "download" } }).total, 1);
    assert.equal(repo.getLibraryByPage({ filters: { source: "local" } }).total, 1);
    assert.equal(repo.getLibraryByPage({ filters: { source: "derived" } }).total, 1);
    assert.equal(repo.getLibraryByPage({}).total, 3);
  } finally {
    db.close();
  }
});

test("bookmark defaults visibility and source when the UI omits them", { skip: !hasSqlite }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vesper-poi-default-"));
  const db = new VesperDatabase({ dir });
  try {
    const now = new Date().toISOString();
    const inserted = db.db.prepare("INSERT INTO playlist(parentHash,hash,configuration,title,url,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?)").run("p", "poi-default", "default-configuration", "POI", "https://example.com/poi", now, now);
    const repo = new LibraryRepository(db);
    const id = repo.addOrUpdatePointOfInterest({ playlist_id: Number(inserted.lastInsertRowid), t_ms: 2500, type: "bookmark", title: "UI bookmark", payload: {} });
    assert.ok(id > 0);
    const marks = repo.getPointsOfInterestForPlaylist(Number(inserted.lastInsertRowid));
    assert.equal(marks.length, 1);
    assert.equal(marks[0].t_ms, 2500);
    assert.equal(marks[0].visibility, 1);
    assert.equal(marks[0].source, "user");
  } finally {
    db.close();
  }
  fs.rmSync(dir, { recursive: true, force: true });
});
