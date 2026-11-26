"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { ThumbnailService, isRemoteImageUrl } = require("../src/main/library/thumbnail-service");

function response(body, options = {}) {
  const type = options.type === undefined ? "image/jpeg" : options.type;
  const status = options.status || 200;
  const headers = new Map();
  if (type) headers.set("content-type", type);
  if (options.length !== undefined) headers.set("content-length", String(options.length));
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => headers.get(String(name).toLowerCase()) ?? null },
    arrayBuffer: async () => body,
  };
}

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "stacher-thumbs-"));
}

test("remote url detection accepts http(s) only", () => {
  assert.equal(isRemoteImageUrl("https://i.ytimg.com/vi/x/hq.jpg"), true);
  assert.equal(isRemoteImageUrl("http://example.com/a.png"), true);
  assert.equal(isRemoteImageUrl("C:\\media\\a.jpg"), false);
  assert.equal(isRemoteImageUrl("/tmp/a.jpg"), false);
  assert.equal(isRemoteImageUrl("file:///tmp/a.jpg"), false);
});

test("auto localization can be disabled by a setting callback", () => {
  assert.equal(new ThumbnailService().shouldAutoLocalize(), true);
  assert.equal(new ThumbnailService({ autoLocalize: () => false }).shouldAutoLocalize(), false);
  assert.equal(new ThumbnailService({ autoLocalize: "0" }).shouldAutoLocalize(), false);
  assert.equal(new ThumbnailService({ autoLocalize: () => { throw new Error("boom"); } }).shouldAutoLocalize(), true);
});

test("downloads a thumbnail once and reuses the local file", async () => {
  const dir = tempDir();
  let calls = 0;
  const service = new ThumbnailService({
    directory: dir,
    fetchImpl: async () => {
      calls += 1;
      return response(Buffer.from([1, 2, 3, 4]));
    },
  });
  const url = "https://i.ytimg.com/vi/demo/hq.jpg";
  const first = await service.localizeUrl(url);
  assert.ok(first && fs.existsSync(first));
  assert.deepEqual([...fs.readFileSync(first)], [1, 2, 3, 4]);
  assert.match(path.basename(first), /\.jpg$/);
  const second = await service.localizeUrl(url);
  assert.equal(second, first);
  assert.equal(calls, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("localizeItem updates the library record to the local path", async () => {
  const dir = tempDir();
  const updates = [];
  const library = { updateLibraryItem: (value) => updates.push(value) };
  const service = new ThumbnailService({ library, directory: dir, fetchImpl: async () => response(Buffer.from("img")) });
  const result = await service.localizeItem({ hash: "abc", thumbnail: "https://example.com/cover.png" });
  assert.equal(result.localized, true);
  assert.equal(updates.length, 1);
  assert.equal(updates[0].hash, "abc");
  assert.equal(updates[0].thumbnail, result.path);
  assert.ok(updates[0].thumbnail.startsWith(dir));
  fs.rmSync(dir, { recursive: true, force: true });
});

test("rejects non-image and oversized responses without updating the library", async () => {
  const dir = tempDir();
  const updates = [];
  const library = { updateLibraryItem: (value) => updates.push(value) };
  const html = new ThumbnailService({ library, directory: dir, fetchImpl: async () => response(Buffer.from("<html>"), { type: "text/html" }) });
  const bad = await html.localizeItem({ hash: "html", thumbnail: "https://example.com/" });
  assert.equal(bad.localized, false);
  assert.match(bad.error, /not an image/i);

  const large = new ThumbnailService({ library, directory: dir, maxBytes: 8, fetchImpl: async () => response(Buffer.alloc(32), { length: 32 }) });
  const tooLarge = await large.localizeItem({ hash: "large", thumbnail: "https://example.com/large.jpg" });
  assert.equal(tooLarge.localized, false);
  assert.match(tooLarge.error, /too large/i);
  assert.equal(updates.length, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("localizeAll honors the requested concurrency limit", async () => {
  const dir = tempDir();
  const items = Array.from({ length: 8 }, (_, index) => ({ hash: "h" + index, thumbnail: "https://example.com/" + index + ".jpg" }));
  let active = 0;
  let peak = 0;
  const library = { updateLibraryItem: () => {}, getItemsWithRemoteThumbnails: () => items };
  const service = new ThumbnailService({
    library,
    directory: dir,
    fetchImpl: async () => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      active -= 1;
      return response(Buffer.from("x"));
    },
  });
  const result = await service.localizeAll({ concurrency: 3 });
  assert.equal(result.localized, 8);
  assert.ok(peak <= 3, "peak concurrency was " + peak);
  assert.ok(peak >= 2, "expected parallel workers, peak was " + peak);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("localizeAll aggregates success, failure and skip counts", async () => {
  const dir = tempDir();
  const progress = [];
  const library = {
    updateLibraryItem: () => {},
    getItemsWithRemoteThumbnails: () => [
      { hash: "ok", thumbnail: "https://example.com/ok.jpg" },
      { hash: "fail", thumbnail: "https://example.com/fail.jpg" },
      { hash: "local", thumbnail: "C:\\media\\local.jpg" },
    ],
  };
  const service = new ThumbnailService({
    library,
    directory: dir,
    fetchImpl: async (url) => {
      if (String(url).includes("fail")) return response(Buffer.from("x"), { status: 500 });
      return response(Buffer.from("ok"));
    },
  });
  const result = await service.localizeAll({ onProgress: (value) => progress.push(value) });
  assert.equal(result.total, 3);
  assert.equal(result.localized, 1);
  assert.equal(result.failed, 1);
  assert.equal(result.skipped, 1);
  assert.equal(progress.length, 3);
  assert.equal(progress[2].completed, 3);
  fs.rmSync(dir, { recursive: true, force: true });
});
