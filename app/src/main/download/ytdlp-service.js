"use strict";

const fs = require("fs");
const { spawn } = require("child_process");
const { prepareBrowserCookieArgs } = require("./browser-cookies");

class YtDlpMetadataService {
  constructor(options = {}) {
    this.binary = options.binary || "yt-dlp";
    this.spawn = options.spawn || spawn;
    this.data = [];
    this.prepareCookieArgs = options.prepareCookieArgs;
  }

  setBinary(binary) {
    if (binary) this.binary = binary;
    return this.binary;
  }

  execute(args, options = {}) {
    const data = [];
    this.data = data;
    return new Promise((resolve, reject) => {
      const binary = options.binary || this.binary;
      const env = { ...process.env, PYTHONIOENCODING: "utf-8" };
      delete env.VESPER_AGENT_API_TOKEN;
      const fullArgs = [...args, "--encoding", "utf-8"];
      const cookiePreparer = this.prepareCookieArgs !== undefined
        ? this.prepareCookieArgs
        : (this.spawn === spawn ? prepareBrowserCookieArgs : null);
      const preparedCookies = cookiePreparer ? cookiePreparer(fullArgs) : { args: fullArgs, cleanup: () => {} };
      const cleanupCookies = typeof preparedCookies?.cleanup === "function" ? preparedCookies.cleanup : () => {};
      const spawnArgs = Array.isArray(preparedCookies?.args) ? preparedCookies.args : fullArgs;
      let child;
      try {
        child = this.spawn(binary, spawnArgs, {
          windowsHide: true,
          env,
          ...(options.signal && { signal: options.signal }),
        });
      } catch (error) {
        cleanupCookies();
        reject(error);
        return;
      }
      if (!child) {
        cleanupCookies();
        reject(new Error("Failed to spawn yt-dlp"));
        return;
      }
      child.stdout?.setEncoding?.("utf8");
      child.stderr?.setEncoding?.("utf8");
      child.stdout?.on("data", (chunk) => { try { data.push(chunk.toString()); } catch (error) { reject(error); } });
      child.stderr?.on("data", (chunk) => { try { data.push(chunk.toString()); } catch (error) { reject(error); } });
      child.once("error", (error) => {
        cleanupCookies();
        reject(error);
      });
      child.once("close", () => {
        cleanupCookies();
        resolve(data);
      });
    });
  }

  executeAllowingExit(args, options = {}) {
    return this.execute(args, options);
  }

  async version(ffmpegPath) {
    const args = ["--verbose"];
    if (ffmpegPath) args.push("--ffmpeg-location", ffmpegPath);
    return this.execute(args);
  }

  getFormats(url, metadataArgs = []) {
    return this.execute([url, "-F", "--no-warnings", ...metadataArgs]);
  }

  getPlaylistItems(url, metadataArgs = []) {
    return this.execute([
      url,
      "--print",
      "%(playlist_index)j,,%(title)j,,%(thumbnail)j,,%(id)j,,%(extractor_key)j,,%(url)j",
      "--flat-playlist",
      "--no-warnings",
      ...metadataArgs,
    ]);
  }

  getVideoUrl(url, metadataArgs = []) {
    return this.execute([
      url,
      "--get-url",
      "--format",
      "(mp4,webm)[height<=?1080][protocol!=dash]",
      "--no-warnings",
      "-S",
      "proto",
      ...metadataArgs,
    ]);
  }

  async loadMetadata(task) {
    if (!task || !task.url) return {};
    const args = ["-f", "best/bestvideo*+bestaudio", ...task.metadataArguments, task.url, "--print", "[metadata] %(title)j,,%(thumbnail)j,,%(filename)j,,%(urls)j,,%(n_entries)j,,%(is_live)j,,%(live_status)j,,", "-I", "1", "--lazy-playlist", "--skip-download"];
    const chunks = await this.execute(args);
    const output = chunks.join("");
    const line = output.split(/\r?\n/).find((entry) => entry.trim().startsWith("[metadata]"));
    if (!line) return {};
    const values = line.trim().slice(10).split(",,").map((value) => value.trim());
    const clean = (value) => {
      if (!value || value === "NA") return "";
      if (!value.startsWith('"')) return value;
      try { return JSON.parse(value); } catch { return value.replace(/^"|"$/g, ""); }
    };
    return {
      title: clean(values[0]),
      thumbnail: clean(values[1]),
      filename: clean(values[2]),
      direct_url: clean(values[3]),
      item_count: Number.parseInt(clean(values[4]), 10) || 1,
      is_live: clean(values[5]) === "true",
      live_status: clean(values[6]) || "not_live",
    };
  }


  /**
   * 解析预览：先按播放列表尝试，再退回单条媒体。
   * 返回结构化数据供界面展示，不承诺站点一定可下载。
   */
  async preview(url, metadataArgs = []) {
    const errors = [];
    let playlistItems = [];
    try {
      const raw = await this.getPlaylistItems(url, metadataArgs);
      playlistItems = this.parsePlaylistItems(raw);
    } catch (error) {
      errors.push(error.message);
    }
    const entries = playlistItems.map((item) => ({ ...item, selected: true }));
    let info = null;
    try {
      info = await this.getMediaInfo(url, metadataArgs);
    } catch (error) {
      errors.push(error.message);
    }
    if (!info && entries.length === 1) info = entries[0];
    const isPlaylist = entries.length > 1 || Number(info?.n_entries) > 1;
    if (!info && !entries.length) {
      throw new Error(errors[0] || "未能解析该链接");
    }
    return {
      url,
      title: info?.title || (entries[0] && entries[0].title) || "",
      thumbnail: info?.thumbnail || (entries[0] && entries[0].thumbnail) || "",
      extractor: info?.extractor || (entries[0] && entries[0].extractor) || "",
      duration: info?.duration || 0,
      uploader: info?.uploader || "",
      isPlaylist,
      count: entries.length || 1,
      entries,
      formats: [],
      warnings: errors.length ? errors : [],
    };
  }

  async getMediaInfo(url, metadataArgs = [], options) {
    const args = [url, "--dump-single-json", "--no-warnings", "--skip-download", ...metadataArgs];
    const chunks = await this.execute(args, options);
    const output = chunks.join("");
    const start = output.indexOf("{");
    if (start < 0) return null;
    let parsed;
    try { parsed = JSON.parse(output.slice(start)); } catch { return null; }
    const entry = parsed.entries && parsed.entries[0] ? parsed.entries[0] : parsed;
    return {
      title: (Array.isArray(parsed.entries) ? parsed.title : entry.title || parsed.title) || "",
      thumbnail: entry.thumbnail || parsed.thumbnail || "",
      extractor: entry.extractor_key || parsed.extractor_key || "",
      duration: Number(entry.duration || parsed.duration || 0),
      uploader: entry.uploader || parsed.uploader || "",
      webpageUrl: entry.webpage_url || parsed.webpage_url || url,
      id: entry.id || parsed.id || "",
      n_entries: Number(parsed.n_entries || parsed.playlist_count || 0),
    };
  }

  parsePlaylistItems(chunks) {
    const lines = (Array.isArray(chunks) ? chunks : [chunks]).join("").split(/\r?\n/);
    const items = [];
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("WARNING") || trimmed.startsWith("ERROR")) continue;
      const parts = trimmed.split(",,");
      if (parts.length < 6) continue;
      const clean = (value) => {
        const text = String(value || "").trim();
        if (!text || text === "NA" || text === "None") return "";
        try { const json = JSON.parse(text); return json === null ? "" : json; } catch { return text; }
      };
      const item = {
        playlist_index: Number(clean(parts[0])) || items.length + 1,
        title: String(clean(parts[1]) || ""),
        thumbnail: String(clean(parts[2]) || ""),
        id: String(clean(parts[3]) || ""),
        extractor: String(clean(parts[4]) || ""),
        url: String(clean(parts[5]) || ""),
      };
      if (!item.url && !item.title) continue;
      items.push(item);
    }
    return items;
  }

  async verify(binary) {
    const target = binary || this.binary;
    if (binary) this.setBinary(binary);
    await fs.promises.access(target, fs.constants.F_OK | fs.constants.X_OK);
    return true;
  }
}

module.exports = { YtDlpMetadataService };
