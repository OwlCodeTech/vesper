"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { VesperDatabase } = require("../src/main/library/database");
const { LibraryRepository } = require("../src/main/library/library-repository");
const { SubtitleIndexer, MAX_SUBTITLE_BYTES } = require("../src/main/library/subtitle-indexer");
const { EventEmitter } = require("events");

test("subtitle parser handles VTT and SRV3", () => {
  const indexer = new SubtitleIndexer({ database: {}, library: {} });
  const cues = indexer.parseVttOrSrt("WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nHello\n\n00:00:04.000 --> 00:00:05.500\nWorld");
  assert.deepEqual(cues, [{ t_ms: 1000, end_t_ms: 3000, text: "Hello" }, { t_ms: 4000, end_t_ms: 5500, text: "World" }]);
  const xml = indexer.parseXmlLikeSubs('<p t="1000" d="2000">Hi<br/>there</p>');
  assert.equal(xml[0].text, "Hi there");
  assert.equal(xml[0].end_t_ms, 3000);
});

test("subtitle manifest indexes preferred language", { skip: !fs.existsSync(path.join(__dirname, "../node_modules/better-sqlite3/build/Release/better_sqlite3.node")) }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-sub-"));
  const db = new VesperDatabase({ dir });
  try {
    db.db.prepare("UPDATE library_settings SET value='true' WHERE setting_key='indexSubtitlesForSearch'").run();
    db.db.prepare("UPDATE library_settings SET value='en' WHERE setting_key='subtitleIndexLanguages'").run();
    const now = new Date().toISOString();
    db.db.prepare("INSERT INTO playlist(parentHash,hash,configuration,title,url,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?)").run("p", "asset-hash", "default-configuration", "Subtitle Video", "https://v", now, now);
    const library = new LibraryRepository(db);
    const indexer = new SubtitleIndexer({ database: db, library, fetch: async () => ({ ok: true, headers: { get: () => "100" }, text: async () => "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello" }) });
    const result = await indexer.indexFromManifest({ manifest: { en: [{ ext: "vtt", url: "https://sub" }] }, source: "manual", playlistHash: "asset-hash", assetHash: "asset-hash" });
    assert.deepEqual(result.indexedLanguages, ["en"]);
    assert.equal(library.getSubtitleTracksForPlaylist(1)[0].plain_text, "Hello");
    assert.equal(MAX_SUBTITLE_BYTES, 5 * 1024 * 1024);
  } finally { db.close(); }
});


function fakeYtDlp(manifest = { en: [{ ext: "vtt", url: "https://subs/en.vtt" }] }) {
  return (_binary, args) => {
    assert.deepEqual(args.slice(1), ["--skip-download", "--no-warnings", "--print", "before_dl:[subtitles_json] %(subtitles)j", "--print", "before_dl:[autocaps_json] %(automatic_captions)j"]);
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.pid = 1234;
    child.kill = () => { child.killed = true; };
    setImmediate(() => {
      child.stdout.emit("data", Buffer.from("[subtitles_json] " + JSON.stringify(manifest) + "\n"));
      child.stderr.emit("data", Buffer.from("[autocaptions_json] {}\n"));
      child.emit("close", 0);
    });
    return child;
  };
}

test("batch reindex emits progress, indexes subtitles and supports search", { skip: !fs.existsSync(path.join(__dirname, "../node_modules/better-sqlite3/build/Release/better_sqlite3.node")) }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-reindex-"));
  const db = new VesperDatabase({ dir });
  try {
    db.saveLibrarySetting("indexSubtitlesForSearch", true);
    db.saveLibrarySetting("subtitleIndexLanguages", "en");
    const now = new Date().toISOString();
    const first = db.db.prepare("INSERT INTO playlist(parentHash,hash,configuration,title,url,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?)").run("p", "batch-1", "default-configuration", "Batch One", "https://example.com/1", now, now);
    db.db.prepare("INSERT INTO playlist(parentHash,hash,configuration,title,url,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?)").run("p", "batch-2", "default-configuration", "Batch Two", "https://example.com/2", now, now);
    db.db.prepare("INSERT INTO subtitles(playlist_id,asset_hash,lang,source,format,cues_json,plain_text,createdAt) VALUES(?,?,?,?,?,?,?,?)").run(Number(first.lastInsertRowid), "batch-1", "en", "manual", "vtt", "[]", "already indexed", now);
    const library = new LibraryRepository(db);
    const indexer = new SubtitleIndexer({ database: db, library, spawn: fakeYtDlp(), fetch: async () => ({ ok: true, headers: { get: () => "100" }, text: async () => "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nSpoken phrase" }) });
    const progress = [];
    const result = await indexer.reindex((state) => progress.push(state));
    assert.equal(result.total, 2);
    assert.equal(result.processed, 2);
    assert.equal(result.indexed, 1);
    assert.equal(result.skipped, 1);
    assert.equal(result.failed, 0);
    assert.equal(result.done, true);
    assert.ok(progress.some((state) => state.currentHash === "batch-2"));
    const item = library.getLibraryItem("batch-2");
    assert.equal(library.getSubtitleTracksForPlaylist(item.id)[0].lang, "en");
    if (db.ftsAvailable) assert.equal(library.findFirstSubtitleHit(item.id, "spoken phrase").text, "Spoken phrase");
  } finally { db.close(); }
});

test("single-item reindex deletes stale tracks and refreshes them", { skip: !fs.existsSync(path.join(__dirname, "../node_modules/better-sqlite3/build/Release/better_sqlite3.node")) }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-reindex-item-"));
  const db = new VesperDatabase({ dir });
  try {
    db.saveLibrarySetting("indexSubtitlesForSearch", true);
    db.saveLibrarySetting("subtitleIndexLanguages", "en");
    const now = new Date().toISOString();
    const row = db.db.prepare("INSERT INTO playlist(parentHash,hash,configuration,title,url,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?)").run("p", "item-1", "default-configuration", "Item", "https://example.com/item", now, now);
    const id = Number(row.lastInsertRowid);
    db.db.prepare("INSERT INTO subtitles(playlist_id,asset_hash,lang,source,format,cues_json,plain_text,createdAt) VALUES(?,?,?,?,?,?,?,?)").run(id, "item-1", "en", "manual", "vtt", "[]", "stale", now);
    const library = new LibraryRepository(db);
    const indexer = new SubtitleIndexer({ database: db, library, spawn: fakeYtDlp(), fetch: async () => ({ ok: true, headers: { get: () => "100" }, text: async () => "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nFresh" }) });
    await indexer.reindexItem(id);
    const tracks = library.getSubtitleTracksForPlaylist(id);
    assert.equal(tracks.length, 1);
    assert.equal(tracks[0].plain_text, "Fresh");
  } finally { db.close(); }
});

test("library subtitle search filters rows and returns cue hit", { skip: !fs.existsSync(path.join(__dirname, "../node_modules/better-sqlite3/build/Release/better_sqlite3.node")) }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-subtitle-search-"));
  const db = new VesperDatabase({ dir });
  try {
    const now = new Date().toISOString();
    const first = Number(db.db.prepare("INSERT INTO playlist(parentHash,hash,configuration,title,url,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?)").run("p", "search-1", "default", "First", "https://example.com/1", now, now).lastInsertRowid);
    db.db.prepare("INSERT INTO playlist(parentHash,hash,configuration,title,url,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?)").run("p", "search-2", "default", "Second", "https://example.com/2", now, now);
    const repo = new LibraryRepository(db);
    repo.persistSubtitleTrack({ playlistId: first, assetHash: "search-1", lang: "en", source: "manual", format: "vtt", cues: [{ t_ms: 1200, end_t_ms: 2500, text: "The hidden phrase" }] });
    const page = repo.getLibraryByPage({ search: "subtitle:hidden_phrase" });
    assert.equal(page.total, 1);
    assert.equal(page.items[0].title, "First");
    assert.equal(page.items[0].subtitle_hit.t_ms, 1200);
    if (db.ftsAvailable) assert.equal(page.items[0].subtitle_hit.lang, "en");
  } finally { db.close(); }
});
