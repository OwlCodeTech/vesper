"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { mediaKind } = require("../src/renderer/media-kind");

test("mediaKind recognizes image/GIF files used by the library", () => {
  assert.equal(mediaKind("clip.gif"), "image");
  assert.equal(mediaKind("cover.PNG"), "image");
  assert.equal(mediaKind("video.mp4"), "video");
  assert.equal(mediaKind("music.mp3"), "audio");
  assert.equal(mediaKind("notes.txt"), "other");
  assert.equal(mediaKind(""), "other");
});
