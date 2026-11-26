"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const DEFAULT_MAX_BYTES = 8 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 8000;
const CONTENT_EXTENSIONS = {
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/avif": ".avif",
  "image/bmp": ".bmp",
};

function sha256(value) {
  return crypto.createHash("sha256").update(String(value)).digest("hex");
}

function isRemoteImageUrl(value) {
  try {
    const parsed = new URL(String(value));
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function extensionFor(url, contentType = "") {
  const mime = String(contentType).split(";")[0].trim().toLowerCase();
  if (CONTENT_EXTENSIONS[mime]) return CONTENT_EXTENSIONS[mime];
  try {
    const ext = path.extname(new URL(String(url)).pathname).toLowerCase();
    if ([".jpg", ".jpeg", ".png", ".webp", ".gif", ".avif", ".bmp"].includes(ext)) return ext === ".jpeg" ? ".jpg" : ext;
  } catch {}
  return ".jpg";
}

class ThumbnailService {
  constructor(options = {}) {
    this.library = options.library;
    this.directory = options.directory || "";
    this.fetchImpl = options.fetchImpl || globalThis.fetch;
    this.maxBytes = Number(options.maxBytes || DEFAULT_MAX_BYTES);
    this.timeoutMs = Number(options.timeoutMs || DEFAULT_TIMEOUT_MS);
    this.onProgress = options.onProgress;
    this.autoLocalize = options.autoLocalize || (() => true);
    this.inFlight = new Map();
  }

  shouldAutoLocalize() {
    try {
      const value = typeof this.autoLocalize === "function" ? this.autoLocalize() : this.autoLocalize;
      return value !== false && value !== "false" && value !== 0 && value !== "0";
    } catch {
      return true;
    }
  }

  async download(url) {
    if (!this.directory) throw new Error("Thumbnail directory is not configured.");
    if (typeof this.fetchImpl !== "function") throw new Error("fetch is unavailable.");
    if (!isRemoteImageUrl(url)) return null;

    await fs.promises.mkdir(this.directory, { recursive: true });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetchImpl.call(globalThis, url, { signal: controller.signal, redirect: "follow" });
      if (!response?.ok) throw new Error("HTTP " + (response?.status || "error"));
      const contentType = response.headers?.get?.("content-type") || "";
      if (contentType && !/^image\//i.test(contentType)) throw new Error("Remote resource is not an image: " + contentType);
      const declared = Number(response.headers?.get?.("content-length") || 0);
      if (declared && declared > this.maxBytes) throw new Error("Remote image is too large: " + declared + " bytes");
      const buffer = Buffer.from(await response.arrayBuffer());
      if (!buffer.length) throw new Error("Remote image is empty.");
      if (buffer.length > this.maxBytes) throw new Error("Remote image is too large: " + buffer.length + " bytes");
      const target = path.join(this.directory, sha256(url) + extensionFor(url, contentType));
      const temp = target + ".part";
      await fs.promises.writeFile(temp, buffer);
      await fs.promises.rename(temp, target);
      return target;
    } finally {
      clearTimeout(timer);
    }
  }

  async localizeUrl(url) {
    if (!isRemoteImageUrl(url)) return null;
    const existing = this.findExisting(url);
    if (existing) return existing;
    if (!this.inFlight.has(url)) {
      const task = this.download(url).finally(() => this.inFlight.delete(url));
      this.inFlight.set(url, task);
    }
    return this.inFlight.get(url);
  }

  findExisting(url) {
    if (!this.directory) return null;
    const base = sha256(url);
    for (const ext of [".jpg", ".png", ".webp", ".gif", ".avif", ".bmp"]) {
      const candidate = path.join(this.directory, base + ext);
      try {
        if (fs.statSync(candidate).size > 0) return candidate;
      } catch {}
    }
    return null;
  }

  async localizeItem(item) {
    if (!item?.hash || !isRemoteImageUrl(item.thumbnail)) return { hash: item?.hash, localized: false, skipped: true };
    try {
      const localPath = await this.localizeUrl(item.thumbnail);
      if (!localPath) return { hash: item.hash, localized: false, skipped: true };
      this.library.updateLibraryItem({ hash: item.hash, thumbnail: localPath });
      return { hash: item.hash, localized: true, path: localPath };
    } catch (error) {
      return { hash: item.hash, localized: false, error: error.message };
    }
  }

  async localizeAll(options = {}) {
    const items = this.library.getItemsWithRemoteThumbnails();
    if (!items.length) return { total: 0, localized: 0, failed: 0, skipped: 0, results: [] };
    const requested = Number(options.concurrency || 4);
    const concurrency = Math.max(1, Math.min(Number.isFinite(requested) ? Math.floor(requested) : 4, items.length));
    const results = new Array(items.length);
    let cursor = 0;
    let completed = 0;
    let localized = 0;
    let failed = 0;
    let skipped = 0;
    const worker = async () => {
      while (true) {
        const index = cursor;
        cursor += 1;
        if (index >= items.length) return;
        const item = items[index];
        const result = await this.localizeItem(item);
        results[index] = result;
        if (result.localized) localized += 1;
        else if (result.error) failed += 1;
        else skipped += 1;
        completed += 1;
        const progress = { total: items.length, completed, localized, failed, skipped, hash: item.hash };
        try { this.onProgress?.(progress); } catch {}
        try { options.onProgress?.(progress); } catch {}
      }
    };
    await Promise.all(Array.from({ length: concurrency }, worker));
    return { total: items.length, localized, failed, skipped, results };
  }
}

module.exports = { ThumbnailService, isRemoteImageUrl, extensionFor, DEFAULT_MAX_BYTES, DEFAULT_TIMEOUT_MS };
