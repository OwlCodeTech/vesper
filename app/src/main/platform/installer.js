"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");

const FETCH_TIMEOUT_MS = 30000;
// 下载安装包本身可能很大，给更长的时间。
const DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000;

// 把 HTTP 状态码转换成用户能看懂的原因。
function describeHttpFailure(label, status) {
  if (status === 403 || status === 429) return label + "失败（HTTP " + status + "）：GitHub 访问受限或请求过于频繁，请稍后重试，或手动下载后放入数据目录";
  if (status === 404) return label + "失败（HTTP 404）：找不到下载资源，发布地址可能已变化";
  if (status >= 500) return label + "失败（HTTP " + status + "）：下载服务器暂时不可用，请稍后重试";
  return label + "失败（HTTP " + status + "）";
}

function describeFetchError(label, error) {
  if (error?.name === "TimeoutError" || error?.name === "AbortError") return new Error(label + "超时：网络连接过慢或无法访问 GitHub，请检查网络后重试");
  return new Error(label + "失败：" + (error?.message || "网络错误") + "，请检查网络后重试");
}

// 解析 SHA2-256SUMS / checksums.sha256 这类“哈希  文件名”格式，返回指定文件的哈希。
function findChecksum(text, filename) {
  for (const line of String(text || "").split(/\r?\n/)) {
    const match = line.trim().match(/^([a-f0-9]{64})\s+\*?(.+)$/i);
    if (match && path.basename(match[2].trim().replace(/\\/g, "/")) === filename) return match[1].toLowerCase();
  }
  // 单文件校验（例如 Deno 的 *.sha256sum，内容可能是 PowerShell Get-FileHash 的列表格式）：只有一个哈希时直接使用。
  const all = String(text || "").match(/\b[a-f0-9]{64}\b/gi) || [];
  if (all.length === 1) return all[0].toLowerCase();
  return null;
}

class InstallService {
  constructor(options = {}) {
    this.fetch = options.fetch || global.fetch;
    this.home = options.home;
    this.platform = options.platform || process.platform;
    this.spawn = options.spawn;
    this.timeoutMs = options.timeoutMs ?? FETCH_TIMEOUT_MS;
    this.downloadTimeoutMs = options.downloadTimeoutMs ?? DOWNLOAD_TIMEOUT_MS;
  }

  async request(url, label, options = {}, timeoutMs = this.timeoutMs) {
    let response;
    try {
      response = await this.fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
    } catch (error) {
      throw describeFetchError(label, error);
    }
    if (!response.ok) throw new Error(describeHttpFailure(label, response.status));
    return response;
  }

  async download(url, label) {
    const response = await this.request(url, label, {}, this.downloadTimeoutMs);
    try {
      return Buffer.from(await response.arrayBuffer());
    } catch (error) {
      throw describeFetchError(label, error);
    }
  }

  // 流式写入 target + ".download"，按 Content-Length 报告进度，校验通过后才改名为正式文件。
  // 失败时删除临时文件，不会留下半个安装包。
  async downloadToFile(url, target, label, { onProgress = () => {}, sha256 = null } = {}) {
    const response = await this.request(url, label, {}, this.downloadTimeoutMs);
    const temp = target + ".download";
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const hash = crypto.createHash("sha256");
    try {
      const total = Number(response.headers?.get?.("content-length")) || 0;
      if (response.body && typeof response.body.getReader === "function") {
        const reader = response.body.getReader();
        const fd = fs.openSync(temp, "w");
        let received = 0;
        let lastReported = -1;
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            const chunk = Buffer.from(value);
            fs.writeSync(fd, chunk);
            hash.update(chunk);
            received += chunk.length;
            if (total) {
              const percent = Math.floor((received / total) * 100);
              if (percent !== lastReported && percent < 100) { lastReported = percent; onProgress(percent); }
            }
          }
        } finally {
          fs.closeSync(fd);
        }
      } else {
        const data = Buffer.from(await response.arrayBuffer());
        hash.update(data);
        fs.writeFileSync(temp, data);
      }
      const actual = hash.digest("hex");
      if (sha256 && actual !== sha256.toLowerCase()) {
        throw new Error(label + "失败：文件校验不通过（SHA-256 不一致），可能下载不完整或被篡改，请重试");
      }
      fs.rmSync(target, { force: true });
      fs.renameSync(temp, target);
      return { filePath: target, sha256: actual, verified: Boolean(sha256) };
    } catch (error) {
      fs.rmSync(temp, { force: true });
      if (/校验不通过/.test(error.message)) throw error;
      throw describeFetchError(label, error);
    }
  }

  // 读取发布方的校验文件；拿不到时返回 null（不影响安装，但结果里 verified 为 false）。
  async fetchChecksum(url, filename) {
    try {
      const response = await this.request(url, "读取校验文件");
      if (typeof response.text !== "function") return null;
      return findChecksum(await response.text(), filename);
    } catch {
      return null;
    }
  }

  async fetchLatestRelease(repository, assetName, options = {}) {
    const response = await this.request("https://api.github.com/repos/" + repository + "/releases/latest", "查询 " + repository + " 最新版本", { headers: { Accept: "application/vnd.github+json" } });
    const data = await response.json();
    const asset = data.assets?.find((item) => item.name === assetName);
    if (!asset) throw new Error("最新版本中没有适用于当前系统（" + this.platform + "）的安装文件：" + assetName);
    if (options.withChecksum) {
      const sums = data.assets?.find((item) => item.name === options.withChecksum);
      return { url: asset.browser_download_url, checksumUrl: sums?.browser_download_url || null };
    }
    return asset.browser_download_url;
  }


  async extractArchive(zipPath, targetDir) {
    fs.rmSync(targetDir, { recursive: true, force: true });
    fs.mkdirSync(targetDir, { recursive: true });
    const extractZip = require("extract-zip");
    await extractZip(zipPath, { dir: path.resolve(targetDir) });
    return targetDir;
  }

  findFile(root, basename) {
    const queue = [root];
    while (queue.length) {
      const dir = queue.shift();
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) queue.push(full);
        else if (entry.name.toLowerCase() === basename.toLowerCase()) return full;
      }
    }
    return null;
  }
  async installYtDlp(onProgress = () => {}) {
    const names = { win32: "yt-dlp.exe", darwin: "yt-dlp_macos", linux: "yt-dlp_linux" };
    const release = await this.fetchLatestRelease("yt-dlp/yt-dlp", names[this.platform], { withChecksum: "SHA2-256SUMS" });
    const sha256 = release.checksumUrl ? await this.fetchChecksum(release.checksumUrl, names[this.platform]) : null;
    const target = path.join(this.home, this.platform === "win32" ? "yt-dlp.exe" : "yt-dlp");
    const result = await this.downloadToFile(release.url, target, "下载 yt-dlp ", { onProgress, sha256 });
    if (this.platform !== "win32") { try { fs.chmodSync(target, 0o755); } catch {} }
    onProgress(100);
    return { ok: true, filePath: target, verified: result.verified };
  }

  async installDeno(onProgress = () => {}) {
    const names = { win32: "deno-x86_64-pc-windows-msvc.zip", darwin: "deno-aarch64-apple-darwin.zip", linux: "deno-x86_64-unknown-linux-gnu.zip" };
    const url = "https://github.com/denoland/deno/releases/latest/download/" + names[this.platform];
    fs.mkdirSync(this.home, { recursive: true });
    // Deno 发布中每个文件都有同名 .sha256sum。
    const sha256 = await this.fetchChecksum(url + ".sha256sum", names[this.platform]);
    if (this.platform !== "win32") {
      const target = path.join(this.home, names[this.platform]);
      await this.downloadToFile(url, target, "下载 Deno ", { onProgress, sha256 });
      onProgress(100);
      return { ok: true, filePath: target };
    }
    const archive = path.join(this.home, names[this.platform]);
    await this.downloadToFile(url, archive, "下载 Deno ", { onProgress, sha256 });
    const extracted = path.join(this.home, "deno-extracted");
    await this.extractArchive(archive, extracted);
    const found = this.findFile(extracted, "deno.exe");
    if (!found) throw new Error("Deno executable not found in archive");
    const target = path.join(this.home, "deno.exe");
    fs.copyFileSync(found, target);
    onProgress(100);
    return { ok: true, filePath: target };
  }

  async installFFmpeg(onProgress = () => {}) {
    const urls = { win32: "https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip", darwin: "https://evermeet.cx/ffmpeg/getrelease/ffmpeg/zip", linux: "https://github.com/yt-dlp/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-linux64-gpl.tar.xz" };
    fs.mkdirSync(this.home, { recursive: true });
    // yt-dlp/FFmpeg-Builds 的发布里附带 checksums.sha256；evermeet（macOS）没有，跳过校验。
    const sumsUrl = urls[this.platform].includes("yt-dlp/FFmpeg-Builds") ? urls[this.platform].replace(/[^/]+$/, "checksums.sha256") : null;
    const sha256 = sumsUrl ? await this.fetchChecksum(sumsUrl, path.basename(urls[this.platform])) : null;
    if (this.platform !== "win32") {
      const target = path.join(this.home, "ffmpeg-archive");
      const result = await this.downloadToFile(urls[this.platform], target, "下载 FFmpeg ", { onProgress, sha256 });
      onProgress(100);
      return { ok: true, filePath: target, verified: result.verified };
    }
    const archive = path.join(this.home, "ffmpeg.zip");
    const downloaded = await this.downloadToFile(urls[this.platform], archive, "下载 FFmpeg ", { onProgress, sha256 });
    const extracted = path.join(this.home, "ffmpeg-extracted");
    await this.extractArchive(archive, extracted);
    const ffmpeg = this.findFile(extracted, "ffmpeg.exe");
    const ffprobe = this.findFile(extracted, "ffprobe.exe");
    if (!ffmpeg || !ffprobe) throw new Error("FFmpeg binaries not found in archive");
    fs.copyFileSync(ffmpeg, path.join(this.home, "ffmpeg.exe"));
    fs.copyFileSync(ffprobe, path.join(this.home, "ffprobe.exe"));
    fs.rmSync(archive, { force: true });
    onProgress(100);
    return { ok: true, filePath: path.join(this.home, "ffmpeg.exe"), ffprobePath: path.join(this.home, "ffprobe.exe"), verified: downloaded.verified };
  }
}

module.exports = { InstallService, describeHttpFailure, findChecksum };
