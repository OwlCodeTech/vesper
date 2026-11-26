"use strict";
const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");

const root = path.resolve(__dirname, "../..");
const toolsDir = path.join(os.homedir(), ".stacher");
const report = path.join(root, "reports", "media-import-e2e.json");
process.env.PATH = toolsDir + path.delimiter + process.env.PATH;
process.env.STACHER_FFMPEG = path.join(toolsDir, "ffmpeg.exe");
process.env.STACHER_FFPROBE = path.join(toolsDir, "ffprobe.exe");

const { VesperDatabase } = require("../src/main/library/database");
const { LibraryRepository } = require("../src/main/library/library-repository");
const { FFmpegManager, FFmpegCommand } = require("../src/main/media/ffmpeg");
const { MediaImporter } = require("../src/main/library/media-importer");

(async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-media-import-"));
  const mediaDir = path.join(dataDir, "media");
  fs.mkdirSync(mediaDir, { recursive: true });
  const source = path.join(root, "test-media", "sample-5s.mp4");
  const mediaPath = path.join(mediaDir, "Imported Video.mp4");
  fs.copyFileSync(source, mediaPath);
  const infoPath = path.join(mediaDir, "Imported Video.info.json");
  fs.writeFileSync(infoPath, JSON.stringify({
    title: "Imported Video Title",
    description: "An imported clip",
    uploader: "Import Tester",
    webpage_url: "https://example.com/watch?v=import-test",
    categories: ["Education"],
    tags: ["alpha", "beta"],
    heatmap: [{ start_time: 1, end_time: 2, value: 0.9 }]
  }));
  const subtitlePath = path.join(mediaDir, "Imported Video.en.vtt");
  fs.writeFileSync(subtitlePath, "WEBVTT\n\n00:00:00.500 --> 00:00:02.000\nHello imported subtitle\n");

  const db = new VesperDatabase({ dir: path.join(dataDir, "storage") });
  const library = new LibraryRepository(db);
  const ffmpeg = new FFmpegManager({ binary: process.env.STACHER_FFMPEG });
  const importer = new MediaImporter({ library, ffmpeg, FFmpegCommand });

  const first = await importer.import({
    filePath: mediaPath,
    configuration: "default-configuration",
    skipSpritesheet: false,
    skipExisting: false,
    tags: ["manual-tag"],
    categories: ["Manual"],
    sourceName: "Import Source",
    infoJsonPath: infoPath,
    subtitlePaths: [subtitlePath],
  });

  const row = library.getLibraryItemByUrl("https://example.com/watch?v=import-test");
  const sprite = library.getSpriteSheet(first.hash);
  const tracks = library.getSubtitleTracksForPlaylist(row.id);
  const expectedHash = crypto.createHash("sha256").update("https://example.com/watch?v=import-test").digest("hex");

  const second = await importer.import({
    filePath: mediaPath,
    skipExisting: true,
    infoJsonPath: infoPath,
  });

  const result = {
    ok: true,
    dataDir,
    hashMatches: first.hash === expectedHash,
    imported: {
      id: row.id,
      title: row.title,
      description: row.description,
      uploader: row.uploader,
      url: row.url,
      duration: row.duration,
      file_size: row.file_size,
      bitrate: row.bitrate,
      tags: row.tags,
      categories: row.categories,
      heatmap: row.heatmap,
      base64thumbPrefix: String(row.base64thumb || "").slice(0, 23),
      file_metadata: row.file_metadata && typeof row.file_metadata === "object" ? Object.keys(row.file_metadata) : [],
    },
    sprite: {
      present: !!sprite,
      bytes: sprite ? Buffer.from(sprite.spritesheet.split(",")[1], "base64").length : 0,
      columns: sprite && sprite.columns,
      rows: sprite && sprite.rows,
    },
    subtitles: {
      count: tracks.length,
      languages: tracks.map((track) => track.lang),
    },
    skipExisting: second.skipped === true,
  };
  if (!result.hashMatches) result.ok = false;
  if (result.imported.title !== "Imported Video Title") result.ok = false;
  if (!result.sprite.present || result.sprite.bytes < 1000) result.ok = false;
  if (result.subtitles.count < 1) result.ok = false;
  if (!result.skipExisting) result.ok = false;
  fs.writeFileSync(report, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  db.close();
  process.exit(result.ok ? 0 : 1);
})().catch((error) => {
  console.error(error.stack);
  fs.writeFileSync(report, JSON.stringify({ ok: false, error: error.stack }, null, 2));
  process.exit(1);
});
