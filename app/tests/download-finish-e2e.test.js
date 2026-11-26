"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { VesperDatabase, hasSqlite } = require("../src/main/library/database");
const { LibraryRepository } = require("../src/main/library/library-repository");
const { MediaImporter } = require("../src/main/library/media-importer");
const { SubtitleIndexer } = require("../src/main/library/subtitle-indexer");
const { finishDownload } = require("../src/main/download/download-finish");

const MEDIA = path.join(__dirname, "..", "..", "test-media", "sample-5s.mp4");

test("finishDownload imports media then indexes subtitles end to end", { skip: !hasSqlite || !fs.existsSync(MEDIA) }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-finish-"));
  const db = new VesperDatabase({ dir: path.join(dir, "storage") });
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/vtt", "Content-Length": 60 });
    res.end("WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello from finish");
  });
  await new Promise(function (r) { server.listen(0, "127.0.0.1", r); });
  try {
    db.saveLibrarySetting("indexSubtitlesForSearch", true);
    db.saveLibrarySetting("subtitleIndexLanguages", "en");
    const library = new LibraryRepository(db);
    const subtitleUrl = "http://127.0.0.1:" + server.address().port + "/sub.vtt";
    const importer = {
      import: async function (opts) {
        const row = library.upsertLibraryItem({ hash: "media-hash", parentHash: opts.parentHash || "media-hash", url: "https://example.com/video", title: "Video", filename: opts.filePath, playlist_index: opts.playlistIndex || 0 });
        return { item: row };
      },
    };
    const subtitleIndexer = new SubtitleIndexer({ database: db, library: library, fetch: async function () { return { ok: true, headers: { get: function () { return "60"; } }, text: async function () { return "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello from finish"; } }; } });
    const task = { configuration: "default-configuration", hash: "parent-hash", playlistItems: [], metadata: { filename: MEDIA }, subtitleManifests: [{ source: "manual", manifest: { en: [{ ext: "vtt", url: subtitleUrl }] } }] };
    const result = await finishDownload({ task: task, importer: importer, subtitleIndexer: subtitleIndexer, shouldAutoImport: function () { return true; } });
    assert.equal(result.skipped, false);
    assert.equal(result.imported.length, 1);
    const row = library.getLibraryItemByUrl("https://example.com/video");
    const tracks = library.getSubtitleTracksForPlaylist(row.id);
    assert.equal(tracks.length, 1);
    assert.equal(tracks[0].lang, "en");
    assert.match(tracks[0].plain_text, /Hello from finish/);
    const hit = library.findFirstSubtitleHit(row.id, "hello");
    assert.ok(hit, "expected subtitle search hit");
  } finally {
    server.close();
    db.close();
  }
});

test("finishDownload imports every playlist item with parent hash", { skip: !hasSqlite }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-finish-pl-"));
  const db = new VesperDatabase({ dir: path.join(dir, "storage") });
  try {
    const library = new LibraryRepository(db);
    const importer = {
      import: async function (opts) {
        const row = library.upsertLibraryItem({ hash: "h-" + opts.playlistIndex, parentHash: opts.parentHash, url: "https://example.com/v" + opts.playlistIndex, title: "V" + opts.playlistIndex, filename: opts.filePath, playlist_index: opts.playlistIndex });
        return { item: row };
      },
    };
    const task = { configuration: "default-configuration", hash: "parent-x", playlistItems: [{ filename: "a.mp4", playlist_index: 1 }, { filename: "b.mp4", playlist_index: 2 }], metadata: {}, subtitleManifests: [] };
    const result = await finishDownload({ task: task, importer: importer, subtitleIndexer: null, shouldAutoImport: function () { return true; } });
    assert.equal(result.imported.length, 2);
    const rows = db.db.prepare("SELECT parentHash, playlist_index FROM playlist ORDER BY playlist_index").all();
    assert.equal(rows.length, 2);
    assert.equal(rows[0].parentHash, "parent-x");
    assert.equal(rows[1].parentHash, "parent-x");
    assert.equal(rows[0].playlist_index, 1);
    assert.equal(rows[1].playlist_index, 2);
  } finally { db.close(); }
});

test("finishDownload skips when auto-import is disabled", { skip: !hasSqlite }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-finish-off-"));
  const db = new VesperDatabase({ dir: path.join(dir, "storage") });
  try {
    let called = 0;
    const result = await finishDownload({ task: { configuration: "x", playlistItems: [], metadata: {} }, importer: { import: async function () { called += 1; return { item: {} }; } }, subtitleIndexer: null, shouldAutoImport: function () { return false; } });
    assert.equal(result.skipped, true);
    assert.equal(called, 0);
  } finally { db.close(); }
});
