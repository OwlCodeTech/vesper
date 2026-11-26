"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { probeMedia, mediaMetadata, subtitleLanguage, generateSpriteSheet } = require("../media/media-tools");
const { SubtitleIndexer } = require("./subtitle-indexer");

const SPRITE_EXTENSIONS = ["mp4", "mkv", "webm"];
const THUMBNAIL_EXTENSIONS = ["mp4", "mkv", "webm", "mov", "avi", "m4v", "ts", "wmv", "flv"];
const IMAGE_EXTENSIONS = ["gif", "jpg", "jpeg", "png", "webp", "bmp", "avif"];

function sha256(value) {
  return crypto.createHash("sha256").update(String(value)).digest("hex");
}

function isUrl(value) {
  try { new URL(value); return true; } catch { return false; }
}

function safeJsonFile(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return {};
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return {};
  }
}

class MediaImporter {
  constructor(options = {}) {
    this.library = options.library;
    this.ffmpeg = options.ffmpeg;
    this.FFmpegCommand = options.FFmpegCommand;
    this.ffprobeBinary = options.ffprobeBinary || process.env.STACHER_FFPROBE || "ffprobe";
    this.spawn = options.spawn;
    this.onImported = options.onImported;
    this.thumbnailService = options.thumbnailService || null;
    this.previewEnabled = options.previewEnabled || (() => true);
    this.deriveTags = options.deriveTags || (() => true);
    this.probe = options.probe || probeMedia;
    this.subtitleParser = new SubtitleIndexer({});
  }

  async import(options = {}) {
    const {
      filePath,
      configuration = "default-configuration",
      skipSpritesheet = false,
      skipExisting = false,
      tags = [],
      categories = [],
      sourceName = "",
      infoJsonPath = null, parentHash = null, playlistIndex = 0,
      subtitlePaths = [], sourceHash = null, derivedType = null, derivedParams = null, generatedAt = null,
    } = options;
    if (!filePath) throw new Error("A media file path is required.");
    if (!fs.existsSync(filePath)) throw new Error("Media file does not exist: " + filePath);

    const probe = await this.probe(filePath, { ffprobeBinary: this.ffprobeBinary, spawn: this.spawn }).catch(() => ({}));
    const info = safeJsonFile(infoJsonPath || (filePath.replace(/\.[^.]+$/, "") + ".info.json"));
    const meta = mediaMetadata(probe, info, filePath);
    const formatTags = probe?.format?.tags || {};

    let url = "file://" + filePath.split(path.sep).join("/");
    for (const key of ["webpage_url", "purl", "url", "source", "comment"]) {
      const value = key === "webpage_url" ? info.webpage_url : formatTags[key];
      if (value && isUrl(value)) { url = value; break; }
    }
    const hash = sha256(url);
    if (skipExisting && this.library.existsLibraryUrl(url)) return { skipped: true, hash, url };

    let title = info.title || formatTags.title || "";
    let uploader = info.uploader || info.channel || formatTags.artist || sourceName || "";
    if (!title) {
      const base = path.basename(filePath);
      title = base.split(".").slice(0, -1).join(".").replaceAll("_", " ") || base;
    }
    // 本地导入不把文件夹名当成上传者；元数据里没有作者时留空。
    if (!uploader) uploader = "";

    const infoCategories = Array.isArray(info.categories) ? info.categories : [];
    const infoTags = Array.isArray(info.tags) ? info.tags : [];
    const inferredTags = infoTags.length ? infoTags : (this.deriveTags?.() === false ? [] : title.split(" ").map((word) => word.replace(/[^a-zA-Z]/g, "")).filter((word) => word.length > 2 && word.length < 15));
    const heatmap = Array.isArray(info.heatmap)
      ? info.heatmap.filter((point) => point && point.start_time !== undefined && point.end_time !== undefined && point.value !== undefined)
          .map((point) => ({ start_time: point.start_time, end_time: point.end_time, value: point.value }))
      : [];

    const item = {
      hash,
      parentHash: parentHash || hash,
      configuration,
      title,
      description: info.description || formatTags.description || "NA",
      thumbnail: info.thumbnail || "",
      url,
      filename: filePath,
      playlist_index: Number(playlistIndex) || 0,
      uploader,
      uploader_id: info.uploader_id || "NA",
      uploader_url: info.uploader_url || "NA",
      channel: info.channel || "NA",
      channel_id: info.channel_id || "NA",
      channel_url: info.channel_url || "NA",
      license: info.license || "NA",
      creators: info.creators || "NA",
      creator: info.creator || "NA",
      timestamp: info.timestamp || "NA",
      upload_date: info.upload_date || "NA",
      release_date: info.release_date || "NA",
      release_timestamp: info.release_timestamp || "NA",
      release_year: info.release_year || "NA",
      modified_timestamp: info.modified_timestamp || "NA",
      modified_date: info.modified_date || "NA",
      channel_follower_count: info.channel_follower_count || "NA",
      channel_is_verified: info.channel_is_verified || "NA",
      location: info.location || "NA",
      view_count: info.view_count || "NA",
      like_count: info.like_count || "NA",
      dislike_count: info.dislike_count || "NA",
      repost_count: info.repost_count || "NA",
      average_rating: info.average_rating || "NA",
      comment_count: info.comment_count || "NA",
      age_limit: info.age_limit || "NA",
      cast: info.cast || "NA",
      duration: meta.duration,
      file_size: meta.file_size,
      bitrate: meta.bitrate,
      categories: [...new Set([...infoCategories, ...(Array.isArray(categories) ? categories : [])])],
      tags: [...new Set([...inferredTags, ...(Array.isArray(tags) ? tags : [])])],
      heatmap,
      file_metadata: probe || {},
      base64thumb: "",
      source_hash: sourceHash,
      derived_type: derivedType,
      derived_params: derivedParams,
      generated_at: generatedAt,
    };

    if (this.thumbnailService && item.thumbnail && this.thumbnailService.shouldAutoLocalize?.() !== false) {
      const localThumbnail = await this.thumbnailService.localizeUrl(item.thumbnail).catch(() => null);
      if (localThumbnail) item.thumbnail = localThumbnail;
    }

    if (!skipSpritesheet || item.thumbnail === "") {
      const thumb = await this.generateThumbnail(filePath).catch(() => "");
      if (thumb) item.base64thumb = thumb;
    }

    const saved = this.library.upsertLibraryItem(item);

    const ext = path.extname(filePath).slice(1).toLowerCase();
    if (!skipSpritesheet && this.previewEnabled?.() !== false && SPRITE_EXTENSIONS.includes(ext) && Number(item.duration) > 0) {
      try {
        const sheet = await generateSpriteSheet({
          ffmpeg: this.ffmpeg,
          input: filePath,
          duration: item.duration,
          itemHash: hash,
          FFmpegCommand: this.FFmpegCommand,
        });
        this.library.saveSpriteSheet(hash, sheet.buffer, sheet.interval, sheet.columns, sheet.rows);
      } catch (error) {
        item.spriteError = error.message;
      }
    }

    if (Array.isArray(subtitlePaths) && subtitlePaths.length) {
      const row = this.library.getLibraryItemByUrl(url);
      for (const subtitlePath of subtitlePaths) {
        try {
          const format = (path.extname(subtitlePath).slice(1) || "vtt").toLowerCase();
          const lang = subtitleLanguage(subtitlePath);
          const body = fs.readFileSync(subtitlePath, "utf8");
          const cues = this.subtitleParser.parseSubtitleBody(body, format);
          if (cues.length && row) this.library.persistSubtitleTrack({ playlistId: row.id, assetHash: hash, lang, source: "manual", format, cues });
        } catch (error) {
          item.subtitleError = error.message;
        }
      }
    }

    if (this.onImported) this.onImported(saved);
    return { skipped: false, hash, url, item: saved };
  }

  async generateThumbnail(filePath) {
    const ext = path.extname(filePath).slice(1).toLowerCase();
    if (IMAGE_EXTENSIONS.includes(ext)) {
      try {
        const data = await fs.promises.readFile(filePath);
        const mime = { gif: "image/gif", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", bmp: "image/bmp", avif: "image/avif" }[ext] || "application/octet-stream";
        return data.length <= 4 * 1024 * 1024 ? "data:" + mime + ";base64," + data.toString("base64") : "";
      } catch { return ""; }
    }
    if (!THUMBNAIL_EXTENSIONS.includes(ext)) return "";
    let offset = 1;
    try {
      const probe = await this.probe(filePath, { ffprobeBinary: this.ffprobeBinary, spawn: this.spawn });
      const duration = parseFloat(probe?.format?.duration || "0");
      if (duration > 30) offset = 25;
      else if (duration > 10) offset = 8;
    } catch {}
    const command = new this.FFmpegCommand({
      input: filePath,
      output: "-",
      itemHash: "",
      options: ["-ss", offset.toFixed(3), "-vf", "thumbnail,scale=320:240", "-frames:v", "1", "-f", "image2pipe", "-vcodec", "mjpeg"],
    });
    const result = await this.ffmpeg.add(command);
    return result.stdout && result.stdout.length ? "data:image/jpeg;base64," + result.stdout.toString("base64") : "";
  }
}

module.exports = { MediaImporter, sha256, isUrl };
