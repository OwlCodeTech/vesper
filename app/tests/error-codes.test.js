"use strict";

// 错误分类表驱动测试（报告 7.2.3）。
const test = require("node:test");
const assert = require("node:assert/strict");
const { classifyErrorCode, describeError, ERROR_TEXT } = require("../src/renderer/error-codes");
const { DownloadError } = require("../src/main/download/ytdlp");

const SAMPLES = [
  ["ERROR: [youtube] abc: Sign in to confirm you're not a bot. Use --cookies-from-browser", "LOGIN_REQUIRED"],
  ["ERROR: unable to download video data: HTTP Error 403: Forbidden", "LOGIN_REQUIRED"],
  ["ERROR: [youtube] abc: Private video. Sign in if you've been granted access", "LOGIN_REQUIRED"],
  ["ERROR: The uploader has not made this video available in your country", "GEO_BLOCKED"],
  ["ERROR: HTTP Error 429: Too Many Requests", "RATE_LIMITED"],
  ["ERROR: [youtube] abc: Video unavailable", "NOT_FOUND"],
  ["ERROR: HTTP Error 404: Not Found", "NOT_FOUND"],
  ["ERROR: Unsupported URL: https://example.com/page", "UNSUPPORTED_URL"],
  ["ERROR: Unable to download webpage: <urlopen error [Errno 11001] getaddrinfo failed>", "NETWORK"],
  ["ERROR: Read timed out.", "NETWORK"],
  ["ERROR: Postprocessing: ffprobe and ffmpeg not found. Please install or provide the path", "FFMPEG_MISSING"],
  ["ERROR: Postprocessing: Conversion failed!", "FFMPEG_ERROR"],
  ["ERROR: [Errno 28] No space left on device", "DISK_FULL"],
  ["ERROR: [download] Requested format is not available", "FORMAT_UNAVAILABLE"],
  ["ERROR: [Errno 13] Permission denied: 'C:\\\\Videos\\\\a.mp4'", "PERMISSION"],
  ["something unexpected broke", "UNKNOWN"],
];

for (const [message, code] of SAMPLES) {
  test("classifies " + code + ": " + message.slice(0, 50), () => {
    assert.equal(classifyErrorCode(message), code);
  });
}

test("every code has Chinese text and a hint", () => {
  for (const [code, text] of Object.entries(ERROR_TEXT)) {
    assert.ok(text.message && text.hint, code);
    assert.match(text.message, /[\u4e00-\u9fa5]/, code);
  }
});

test("describeError strips the IPC prefix and prefers an explicit code", () => {
  const info = describeError(new Error("Error invoking remote method 'x:y': Error: HTTP Error 429"));
  assert.equal(info.code, "RATE_LIMITED");
  assert.equal(info.detail, "HTTP Error 429");
  assert.equal(describeError({ message: "whatever", code: "DISK_FULL" }).code, "DISK_FULL");
});

test("main-process download errors carry the same code", () => {
  const error = new DownloadError("ERROR: HTTP Error 429: Too Many Requests", null);
  assert.equal(error.errorCode, "RATE_LIMITED");
});
