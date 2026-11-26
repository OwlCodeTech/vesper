"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("events");
const { extractUrls, classifyInput, classifyBatchUrls } = require("../src/main/download/link-utils");
const { YtDlpMetadataService } = require("../src/main/download/ytdlp-service");

function fakeChild(lines) {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  setTimeout(() => { for (const line of lines) child.stdout.emit("data", Buffer.from(line + "\n")); child.emit("close", 0); }, 5);
  return child;
}

test("extracts links from share text without dropping query parameters", () => {
  const text = "看看这个 https://example.com/watch?v=abc&token=xyz，还有（https://example.com/b）和 https://example.com/watch?v=abc&token=xyz";
  assert.deepEqual(extractUrls(text), ["https://example.com/watch?v=abc&token=xyz", "https://example.com/b"]);
  assert.deepEqual(classifyInput("没有链接的文字").urls, []);
  assert.equal(classifyInput("没有链接的文字").hasTextWithoutUrl, true);
});

test("preview returns playlist entries and metadata", async () => {
  const service = new YtDlpMetadataService({ binary: "fake-ytdlp" });
  const calls = [];
  service.spawn = (bin, args) => {
    calls.push(args);
    if (!args.includes("--dump-single-json")) {
      return fakeChild([
        '1,,"One",,https://img/1.jpg,,id1,,Youtube,,https://example.com/1',
        '2,,"Two",,https://img/2.jpg,,id2,,Youtube,,https://example.com/2',
      ]);
    }
    return fakeChild([JSON.stringify({ title: "Playlist", n_entries: 2, entries: [{ title: "One", duration: 10 }] })]);
  };
  const result = await service.preview("https://example.com/list");
  assert.equal(result.isPlaylist, true);
  assert.equal(result.count, 2);
  assert.equal(result.entries[0].title, "One");
  assert.equal(result.title, "Playlist");
  assert.ok(calls.every((args) => args.includes("--no-warnings")));
});

test("preview falls back to single item metadata when playlist listing is empty", async () => {
  const service = new YtDlpMetadataService({ binary: "fake-ytdlp" });
  service.spawn = (bin, args) => {
    if (args.includes("--flat-playlist")) return fakeChild([]);
    return fakeChild([JSON.stringify({ title: "Single", duration: 30, extractor_key: "Generic", thumbnail: "https://img/x.jpg" })]);
  };
  const result = await service.preview("https://example.com/v");
  assert.equal(result.isPlaylist, false);
  assert.equal(result.title, "Single");
  assert.equal(result.extractor, "Generic");
  assert.equal(result.count, 1);
});

test("batch classification flags playlist candidates without expanding web pages", () => {
  const result = classifyBatchUrls("https://example.com/watch?v=a https://example.com/playlist?list=PL123 https://example.com/page");
  assert.equal(result.urls.length, 3);
  assert.deepEqual(result.playlistCandidates, ["https://example.com/playlist?list=PL123"]);
  assert.equal(result.individual.length, 2);
  assert.match(result.note, /播放列表/);
});
