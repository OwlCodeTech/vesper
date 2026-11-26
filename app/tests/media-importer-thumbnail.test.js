"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { MediaImporter } = require("../src/main/library/media-importer");

test("media import replaces a remote thumbnail with the localized path", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-import-thumb-"));
  const filePath = path.join(dir, "sample.mp3");
  fs.writeFileSync(filePath, "not really audio");
  const infoPath = path.join(dir, "sample.info.json");
  fs.writeFileSync(infoPath, JSON.stringify({ title: "Sample", webpage_url: "https://example.com/v", thumbnail: "https://example.com/thumb.jpg" }));
  let saved = null;
  const library = {
    existsLibraryUrl: () => false,
    upsertLibraryItem: (item) => { saved = item; return item; },
    getLibraryItemByUrl: () => null,
  };
  const importer = new MediaImporter({
    library,
    ffmpeg: { add: async () => ({ stdout: Buffer.alloc(0) }) },
    FFmpegCommand: class {},
    spawn: () => { throw new Error("ffprobe unavailable"); },
    thumbnailService: { localizeUrl: async () => path.join(dir, "local-thumb.jpg") },
    infoJsonPath: infoPath,
  });
  const result = await importer.import({ filePath, infoJsonPath: infoPath });
  assert.equal(result.skipped, false);
  assert.equal(saved.thumbnail, path.join(dir, "local-thumb.jpg"));
  assert.equal(saved.title, "Sample");
  fs.rmSync(dir, { recursive: true, force: true });
});

test("media import keeps the remote thumbnail when auto localization is disabled", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-import-thumb-off-"));
  const filePath = path.join(dir, "sample.mp3");
  fs.writeFileSync(filePath, "not really audio");
  const infoPath = path.join(dir, "sample.info.json");
  fs.writeFileSync(infoPath, JSON.stringify({ title: "Sample", webpage_url: "https://example.com/v", thumbnail: "https://example.com/thumb.jpg" }));
  let saved = null;
  const library = {
    existsLibraryUrl: () => false,
    upsertLibraryItem: (item) => { saved = item; return item; },
    getLibraryItemByUrl: () => null,
  };
  let localized = 0;
  const importer = new MediaImporter({
    library,
    ffmpeg: { add: async () => ({ stdout: Buffer.alloc(0) }) },
    FFmpegCommand: class {},
    spawn: () => { throw new Error("ffprobe unavailable"); },
    thumbnailService: { shouldAutoLocalize: () => false, localizeUrl: async () => { localized += 1; return path.join(dir, "local.jpg"); } },
  });
  await importer.import({ filePath, infoJsonPath: infoPath });
  assert.equal(localized, 0);
  assert.equal(saved.thumbnail, "https://example.com/thumb.jpg");
  fs.rmSync(dir, { recursive: true, force: true });
});

test("derive tags setting controls title-derived tags", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-import-tags-"));
  const filePath = path.join(dir, "sample.mp3");
  fs.writeFileSync(filePath, "not really audio");
  const infoPath = path.join(dir, "sample.info.json");
  fs.writeFileSync(infoPath, JSON.stringify({ title: "Alpha Beta Video", webpage_url: "https://example.com/v" }));
  const run = async (enabled) => {
    let saved = null;
    const importer = new MediaImporter({
      library: { existsLibraryUrl: () => false, upsertLibraryItem: (item) => { saved = item; return item; }, getLibraryItemByUrl: () => null },
      ffmpeg: { add: async () => ({ stdout: Buffer.alloc(0) }) },
      FFmpegCommand: class {},
      probe: async () => ({}),
      deriveTags: () => enabled,
    });
    await importer.import({ filePath, infoJsonPath: infoPath });
    return saved.tags;
  };
  assert.deepEqual(await run(false), []);
  assert.deepEqual(await run(true), ["Alpha", "Beta", "Video"]);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("generate previews setting controls sprite sheet creation", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-import-preview-"));
  const filePath = path.join(dir, "sample.mp4");
  fs.writeFileSync(filePath, "not really video");
  const infoPath = path.join(dir, "sample.info.json");
  fs.writeFileSync(infoPath, JSON.stringify({ title: "Preview", webpage_url: "https://example.com/v" }));
  const run = async (enabled) => {
    let spriteCalls = 0;
    const importer = new MediaImporter({
      library: {
        existsLibraryUrl: () => false,
        upsertLibraryItem: (item) => item,
        getLibraryItemByUrl: () => null,
        saveSpriteSheet: () => { spriteCalls += 1; },
      },
      ffmpeg: { add: async () => ({ stdout: Buffer.from("sprite") }) },
      FFmpegCommand: class {},
      probe: async () => ({ format: { duration: "120" }, streams: [{ codec_type: "video", codec_name: "h264" }] }),
      previewEnabled: () => enabled,
    });
    await importer.import({ filePath, infoJsonPath: infoPath });
    return spriteCalls;
  };
  assert.equal(await run(false), 0);
  assert.equal(await run(true), 1);
  fs.rmSync(dir, { recursive: true, force: true });
});
