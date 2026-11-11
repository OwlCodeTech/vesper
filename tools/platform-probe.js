#!/usr/bin/env node
"use strict";
// 平台兼容探测与单元测试共用分类逻辑。
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const OUTPUT = path.join(ROOT, "reports", "platform-probe.json");
const DEFAULT_URLS = {
  youtube: process.env.VESPER_PROBE_YOUTUBE || "https://www.youtube.com/watch?v=jNQXAC9IVRw",
  bilibili: process.env.VESPER_PROBE_BILIBILI || "https://www.bilibili.com/video/BV1xx411c7mD/",
  soundcloud: process.env.VESPER_PROBE_SOUNDCLOUD || "https://soundcloud.com/forss/flickermood",
};

function findBinary() {
  const candidates = [process.env.VESPER_YTDLP, process.env.STACHER_YTDLP, path.join(os.homedir(), ".vesper", process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp"), path.join(os.homedir(), ".stacher", process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp")].filter(Boolean);
  for (const candidate of candidates) if (fs.existsSync(candidate)) return candidate;
  const which = spawnSync(process.platform === "win32" ? "where.exe" : "which", ["yt-dlp"], { encoding: "utf8", windowsHide: true });
  if (which.status === 0) return which.stdout.split(/\r?\n/).map((line) => line.trim()).find(Boolean) || null;
  return null;
}

function classify(stderr) {
  const text = String(stderr || "").toLowerCase();
  if (text.includes("sign in") || text.includes("login") || text.includes("cookies")) return "auth-required";
  if (text.includes("geo") || text.includes("not available in your country")) return "geo-restricted";
  if (text.includes("unsupported url") || text.includes("no suitable extractor")) return "unsupported";
  if (text.includes("timed out") || text.includes("timeout") || text.includes("network") || text.includes("timedout") || text.includes("connection")) return "network";
  if (text.includes("private video") || text.includes("members-only")) return "private";
  return "error";
}

function probe(binary, platform, url) {
  const started = Date.now();
  const result = spawnSync(binary, ["--dump-single-json", "--no-warnings", "--skip-download", "--socket-timeout", "20", url], { encoding: "utf8", windowsHide: true, timeout: 90000, maxBuffer: 32 * 1024 * 1024 });
  const stdout = result.stdout || "";
  let info = null;
  try { const start = stdout.indexOf("{"); if (start >= 0) info = JSON.parse(stdout.slice(start)); } catch {}
  const entry = info?.entries?.[0] || info;
  return { platform, url, status: result.status === 0 && info ? "ok" : classify(result.stderr || result.error?.message || stdout), durationMs: Date.now() - started, title: entry?.title || "", extractor: entry?.extractor_key || info?.extractor_key || "", playlist: Boolean(info?.entries), entryCount: Array.isArray(info?.entries) ? info.entries.length : 0, error: info ? "" : String(result.stderr || result.error?.message || "").trim().split(/\r?\n/).slice(-4).join(" ").slice(0, 600) };
}

function run() {
  const binary = findBinary();
  const report = binary ? { ok: false, generatedAt: new Date().toISOString(), binary, scope: "metadata-only", results: Object.entries(DEFAULT_URLS).map(([platform, url]) => probe(binary, platform, url)) } : { ok: false, generatedAt: new Date().toISOString(), reason: "yt-dlp not available", results: [] };
  if (report.results.some((item) => item.status === "ok")) report.ok = true;
  fs.mkdirSync(path.dirname(OUTPUT), { recursive: true });
  fs.writeFileSync(OUTPUT, JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report, null, 2));
  return report;
}

if (require.main === module) { if (!run().ok) process.exitCode = 1; }
module.exports = { classify, DEFAULT_URLS, findBinary, probe, run };
