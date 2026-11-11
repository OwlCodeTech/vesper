"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const extractZip = require("extract-zip");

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

  async fetchLatestRelease(repository, assetName) {
    const response = await this.request("https://api.github.com/repos/" + repository + "/releases/latest", "查询 " + repository + " 最新版本", { headers: { Accept: "application/vnd.github+json" } });
    const data = await response.json();
    const asset = data.assets?.find((item) => item.name === assetName);
    if (!asset) throw new Error("最新版本中没有适用于当前系统（" + this.platform + "）的安装文件：" + assetName);
    return asset.browser_download_url;
  }


  async extractArchive(zipPath, targetDir) {
    fs.rmSync(targetDir, { recursive: true, force: true });
    fs.mkdirSync(targetDir, { recursive: true });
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
    const url = await this.fetchLatestRelease("yt-dlp/yt-dlp", names[this.platform]);
    const data = await this.download(url, "下载 yt-dlp ");
    const target = path.join(this.home, this.platform === "win32" ? "yt-dlp.exe" : "yt-dlp");
    fs.mkdirSync(this.home, { recursive: true });
    fs.writeFileSync(target, data);
    onProgress(100);
    return { ok: true, filePath: target };
  }

  async installDeno(onProgress = () => {}) {
    const names = { win32: "deno-x86_64-pc-windows-msvc.zip", darwin: "deno-aarch64-apple-darwin.zip", linux: "deno-x86_64-unknown-linux-gnu.zip" };
    const url = "https://github.com/denoland/deno/releases/latest/download/" + names[this.platform];
    const data = await this.download(url, "下载 Deno ");
    fs.mkdirSync(this.home, { recursive: true });
    if (this.platform !== "win32") {
      const target = path.join(this.home, names[this.platform]);
      fs.writeFileSync(target, data);
      onProgress(100);
      return { ok: true, filePath: target };
    }
    const archive = path.join(this.home, names[this.platform]);
    fs.writeFileSync(archive, data);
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
    const data = await this.download(urls[this.platform], "下载 FFmpeg ");
    fs.mkdirSync(this.home, { recursive: true });
    if (this.platform !== "win32") {
      const target = path.join(this.home, "ffmpeg-archive");
      fs.writeFileSync(target, data);
      onProgress(100);
      return { ok: true, filePath: target };
    }
    const archive = path.join(this.home, "ffmpeg.zip");
    fs.writeFileSync(archive, data);
    const extracted = path.join(this.home, "ffmpeg-extracted");
    await this.extractArchive(archive, extracted);
    const ffmpeg = this.findFile(extracted, "ffmpeg.exe");
    const ffprobe = this.findFile(extracted, "ffprobe.exe");
    if (!ffmpeg || !ffprobe) throw new Error("FFmpeg binaries not found in archive");
    fs.copyFileSync(ffmpeg, path.join(this.home, "ffmpeg.exe"));
    fs.copyFileSync(ffprobe, path.join(this.home, "ffprobe.exe"));
    onProgress(100);
    return { ok: true, filePath: path.join(this.home, "ffmpeg.exe"), ffprobePath: path.join(this.home, "ffprobe.exe") };
  }
}

module.exports = { InstallService, describeHttpFailure };
