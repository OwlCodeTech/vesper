"use strict";

// 依赖安装：流式写入、进度、SHA-256 校验（报告 T4-05）。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { InstallService, findChecksum } = require("../src/main/platform/installer");

const sha = (data) => crypto.createHash("sha256").update(data).digest("hex");

function streamResponse(data, chunks = 4) {
  const size = Math.ceil(data.length / chunks);
  let offset = 0;
  return {
    ok: true,
    headers: { get: (name) => (name.toLowerCase() === "content-length" ? String(data.length) : null) },
    body: { getReader: () => ({ read: async () => {
      if (offset >= data.length) return { done: true };
      const value = new Uint8Array(data.subarray(offset, offset + size));
      offset += size;
      return { done: false, value };
    } }) },
  };
}

function ytdlpFetch(payload, sums) {
  return async (url) => {
    if (url.includes("/releases/latest")) return { ok: true, json: async () => ({ assets: [
      { name: "yt-dlp.exe", browser_download_url: "https://example.com/yt-dlp.exe" },
      { name: "SHA2-256SUMS", browser_download_url: "https://example.com/SHA2-256SUMS" },
    ] }) };
    if (url.endsWith("SHA2-256SUMS")) return { ok: true, text: async () => sums };
    return streamResponse(payload);
  };
}

test("findChecksum reads multi-file sums and single-hash files", () => {
  const h1 = "a".repeat(64);
  const h2 = "b".repeat(64);
  assert.equal(findChecksum(h1 + "  yt-dlp\n" + h2 + "  yt-dlp.exe\n", "yt-dlp.exe"), h2);
  assert.equal(findChecksum(h1 + " *ffmpeg.zip", "ffmpeg.zip"), h1);
  assert.equal(findChecksum("Algorithm : SHA256\nHash      : " + h1.toUpperCase() + "\nPath : D:\\deno.zip", "deno.zip"), h1);
  assert.equal(findChecksum(h1 + "  other\n" + h2 + "  another\n", "missing"), null);
});

test("yt-dlp install streams to disk, reports progress and verifies the hash", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vesper-install-"));
  const payload = Buffer.alloc(4000, 7);
  const service = new InstallService({ home: dir, platform: "win32", fetch: ytdlpFetch(payload, sha(payload) + "  yt-dlp.exe\n") });
  const progress = [];
  const result = await service.installYtDlp((value) => progress.push(value));
  assert.equal(result.verified, true);
  assert.deepEqual(fs.readFileSync(result.filePath), payload);
  assert.ok(progress.length >= 3, "progress: " + progress.join(","));
  assert.equal(progress[progress.length - 1], 100);
  assert.equal(fs.existsSync(result.filePath + ".download"), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("hash mismatch fails the install and leaves no partial file", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vesper-install-bad-"));
  const payload = Buffer.from("tampered");
  const service = new InstallService({ home: dir, platform: "win32", fetch: ytdlpFetch(payload, "c".repeat(64) + "  yt-dlp.exe\n") });
  await assert.rejects(() => service.installYtDlp(), /校验不通过/);
  assert.equal(fs.existsSync(path.join(dir, "yt-dlp.exe")), false);
  assert.equal(fs.existsSync(path.join(dir, "yt-dlp.exe.download")), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("an existing yt-dlp is kept when the new download fails", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vesper-install-keep-"));
  fs.writeFileSync(path.join(dir, "yt-dlp.exe"), "old");
  const service = new InstallService({ home: dir, platform: "win32", fetch: ytdlpFetch(Buffer.from("x"), "d".repeat(64) + "  yt-dlp.exe\n") });
  await assert.rejects(() => service.installYtDlp());
  assert.equal(fs.readFileSync(path.join(dir, "yt-dlp.exe"), "utf8"), "old");
  fs.rmSync(dir, { recursive: true, force: true });
});
