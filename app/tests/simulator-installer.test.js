"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { SimulatedDownload } = require("../src/main/diagnostics/simulator");
const { InstallService } = require("../src/main/platform/installer");

test("simulated download completes and supports pause/cancel", async () => {
  const sim = new SimulatedDownload({ mode: "single" });
  sim.start();
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.equal(sim.state, "complete");
  assert.equal(sim.status.percent_complete, 100);
  const cancelled = new SimulatedDownload();
  cancelled.start();
  cancelled.cancel();
  assert.equal(cancelled.state, "canceled");
});

test("install service resolves a GitHub asset and writes bytes", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-install-"));
  const service = new InstallService({
    home: dir,
    platform: "win32",
    fetch: async (url) => {
      if (url.includes("/releases/latest")) return { ok: true, json: async () => ({ assets: [{ name: "yt-dlp.exe", browser_download_url: "https://example.com/yt-dlp.exe" }] }) };
      return { ok: true, arrayBuffer: async () => Uint8Array.from(Buffer.from("binary")).buffer };
    },
  });
  const result = await service.installYtDlp();
  assert.equal(result.ok, true);
  assert.equal(fs.readFileSync(result.filePath, "utf8"), "binary");
});

test("installer extracts ffmpeg binaries instead of keeping zip", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-ffmpeg-extract-"));
  const service = new InstallService({ home: dir, platform: "win32", fetch: async () => ({ ok: true, arrayBuffer: async () => Uint8Array.from(Buffer.from("zip")).buffer }) });
  let called = 0;
  service.extractArchive = async (zipPath, targetDir) => {
    called += 1;
    fs.mkdirSync(path.join(targetDir, "ffmpeg-bin"), { recursive: true });
    fs.writeFileSync(path.join(targetDir, "ffmpeg-bin", "ffmpeg.exe"), "ffmpeg");
    fs.writeFileSync(path.join(targetDir, "ffmpeg-bin", "ffprobe.exe"), "ffprobe");
    return targetDir;
  };
  const result = await service.installFFmpeg();
  assert.equal(called, 1);
  assert.equal(fs.readFileSync(path.join(dir, "ffmpeg.exe"), "utf8"), "ffmpeg");
  assert.equal(fs.readFileSync(path.join(dir, "ffprobe.exe"), "utf8"), "ffprobe");
  assert.equal(result.ffprobePath, path.join(dir, "ffprobe.exe"));
});
