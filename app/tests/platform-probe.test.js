"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { classify, DEFAULT_URLS, findBinary } = require("../../tools/platform-probe");

test("platform probe distinguishes auth, geo, unsupported, network and private errors", () => {
  assert.equal(classify("Sign in to confirm your age"), "auth-required");
  assert.equal(classify("This video is not available in your country"), "geo-restricted");
  assert.equal(classify("Unsupported URL: x"), "unsupported");
  assert.equal(classify("Connection timed out"), "network");
  assert.equal(classify("Private video"), "private");
  assert.equal(classify("ERROR: something else"), "error");
});

test("platform probe exposes metadata-only platform defaults", () => {
  assert.equal(DEFAULT_URLS.youtube.includes("youtube.com"), true);
  assert.equal(DEFAULT_URLS.bilibili.includes("bilibili.com"), true);
  assert.equal(DEFAULT_URLS.soundcloud.includes("soundcloud.com"), true);
});

test("platform probe finds an injected yt-dlp binary", () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "vesper-probe-"));
  const fake = path.join(temp, "yt-dlp.exe");
  fs.writeFileSync(fake, "x");
  const old = process.env.VESPER_YTDLP;
  process.env.VESPER_YTDLP = fake;
  try { assert.equal(findBinary(), fake); }
  finally { if (old === undefined) delete process.env.VESPER_YTDLP; else process.env.VESPER_YTDLP = old; fs.rmSync(temp, { recursive: true, force: true }); }
});

