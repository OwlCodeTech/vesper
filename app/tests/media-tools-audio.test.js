"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const html = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "index.html"), "utf8");
const app = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "app.js"), "utf8");
const server = fs.readFileSync(path.join(__dirname, "..", "src", "main", "ffmpeg-tools.js"), "utf8");

test("audio conversion tool is exposed with audio-only formats", () => {
  assert.ok(html.includes('data-tool="audio-convert"'));
  assert.ok(app.includes('"audio-convert": "音频转换"'));
  assert.ok(app.includes('tool === "audio" || tool === "audio-convert"'));
  for (const format of ["mp3", "m4a", "flac", "wav", "aac", "ogg"]) {
    assert.ok(app.includes('value="' + format + '"'), "missing format " + format);
  }
});

test("audio converters require audio-only codecs", () => {
  for (const format of ["mp3", "flac", "wav", "aac", "ogg"]) {
    const pattern = new RegExp(format + ": \\{[^}]*isAudioOnly: true");
    assert.ok(pattern.test(server), "missing audio-only codec for " + format);
  }
});
