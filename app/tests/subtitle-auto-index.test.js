"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const test = require("node:test");
const assert = require("node:assert/strict");
const { VesperDatabase } = require("../src/main/library/database");
const { LibraryRepository } = require("../src/main/library/library-repository");
const { SubtitleIndexer } = require("../src/main/library/subtitle-indexer");

test("subtitle index persists cues after media import", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-sub-auto-"));
  const db = new VesperDatabase({ dir });
  try {
    db.saveLibrarySetting("indexSubtitlesForSearch", true);
    db.saveLibrarySetting("subtitleIndexLanguages", "en");
    const now = new Date().toISOString();
    db.db.prepare("INSERT INTO playlist(parentHash,hash,configuration,title,url,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?)").run("parent", "asset", "default", "Imported", "https://media", now, now);
    const library = new LibraryRepository(db);
    const indexer = new SubtitleIndexer({ database: db, library, fetch: async () => ({ ok: true, headers: { get: () => "100" }, text: async () => "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nIndexed after import" }) });
    const result = await indexer.indexFromManifest({ manifest: { en: [{ ext: "vtt", url: "https://subs" }] }, source: "manual", playlistHash: "asset", assetHash: "asset" });
    assert.deepEqual(result.indexedLanguages, ["en"]);
    const row = db.db.prepare("SELECT id FROM playlist WHERE hash=?").get("asset");
    assert.equal(library.getSubtitleTracksForPlaylist(row.id)[0].plain_text, "Indexed after import");
  } finally { db.close(); }
});

