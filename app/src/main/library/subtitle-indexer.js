"use strict";

const { spawn } = require("child_process");

const SUPPORTED = ["vtt", "srt", "srv3", "ttml"];
const MAX_SUBTITLE_BYTES = 5 * 1024 * 1024;
const TIMEOUT_MS = 15000;
const MANIFEST_ARGS = [
  "--skip-download",
  "--no-warnings",
  "--print",
  "before_dl:[subtitles_json] %(subtitles)j",
  "--print",
  "before_dl:[autocaps_json] %(automatic_captions)j",
];

class SubtitleIndexer {
  constructor(options = {}) {
    this.database = options.database;
    this.library = options.library;
    this.fetch = options.fetch || global.fetch;
    this.spawn = options.spawn || spawn;
    this.binary = options.binary || process.env.STACHER_YTDLP || "yt-dlp";
    this.timeoutMs = options.timeoutMs || TIMEOUT_MS;
    this.running = false;
    this.cancelled = false;
    this.currentProcess = null;
  }

  getSettings() {
    try {
      const enabled = this.database.getLibrarySetting("indexSubtitlesForSearch");
      if (!(enabled && enabled.value)) return { enabled: false, languages: [] };
      const setting = this.database.getLibrarySetting("subtitleIndexLanguages");
      const value = setting ? String(setting.value || "") : "en";
      if (value.trim() === "*") return { enabled: true, languages: "*" };
      const languages = value.split(",").map((item) => item.trim().toLowerCase()).filter(Boolean);
      return { enabled: true, languages: languages.length ? languages : ["en"] };
    } catch {
      return { enabled: false, languages: [] };
    }
  }

  settings() { return this.getSettings(); }

  selectLanguages(manifest, wanted) {
    const available = Object.keys(manifest || {});
    if (wanted === "*") return available;
    const selected = new Set();
    for (const language of wanted) {
      if (available.includes(language)) {
        selected.add(language);
        continue;
      }
      for (const candidate of available.filter((item) => item.toLowerCase().startsWith(language + "-"))) selected.add(candidate);
    }
    return Array.from(selected);
  }

  pickBestFormat(entries) {
    if (!Array.isArray(entries) || entries.length === 0) return null;
    for (const extension of SUPPORTED) {
      const entry = entries.find((item) => String(item.ext || "").toLowerCase() === extension && typeof item.url === "string" && item.url.length > 0);
      if (entry) return { format: extension, url: entry.url };
    }
    return null;
  }

  playlistIdFor(hash) {
    if (this.library?.getPlaylistIdByHash) return this.library.getPlaylistIdByHash(hash);
    return this.database?.db?.prepare("SELECT id FROM playlist WHERE hash = ?").get(hash)?.id ?? null;
  }

  async indexFromManifest(options) {
    const { manifest, source, playlistHash, assetHash } = options;
    const result = { indexedLanguages: [], skippedLanguages: [] };
    const settings = this.getSettings();
    if (!settings.enabled) {
      result.skipReason = 'setting "indexSubtitlesForSearch" is disabled';
      return result;
    }
    if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
      result.skipReason = "manifest is not an object";
      return result;
    }

    let playlistId = this.playlistIdFor(playlistHash);
    if (playlistId == null) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      playlistId = this.playlistIdFor(playlistHash);
    }
    if (playlistId == null) {
      result.skipReason = "no playlist row found for hash " + String(playlistHash).slice(0, 8);
      return result;
    }

    const languages = this.selectLanguages(manifest, settings.languages);
    if (!languages.length) {
      const available = Object.keys(manifest).join(",");
      const wanted = settings.languages === "*" ? "*" : settings.languages.join(",");
      result.skipReason = "no matching languages (wanted=[" + wanted + "], available=[" + available + "])";
      return result;
    }

    for (const language of languages) {
      if (this.cancelled) break;
      const best = this.pickBestFormat(manifest[language]);
      if (!best) {
        result.skippedLanguages.push(language);
        continue;
      }
      try {
        const body = await this.fetchWithLimit(best.url);
        const cues = this.parseSubtitleBody(body, best.format);
        if (!cues.length) {
          result.skippedLanguages.push(language);
          continue;
        }
        this.persistSubtitleTrack({ playlistId, assetHash, lang: language, source, format: best.format, cues });
        result.indexedLanguages.push(language);
      } catch {
        result.skippedLanguages.push(language);
      }
    }
    return result;
  }

  persistSubtitleTrack(track) {
    if (this.library?.persistSubtitleTrack) return this.library.persistSubtitleTrack(track);
    const cues = JSON.stringify(track.cues || []);
    const plainText = (track.cues || []).map((cue) => String(cue.text || "").replace(/\s+/g, " ").trim()).filter(Boolean).join(" ");
    const result = this.database.db.prepare("INSERT INTO subtitles(playlist_id,asset_hash,lang,source,format,cues_json,plain_text,createdAt) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(playlist_id,lang,source) DO UPDATE SET asset_hash=excluded.asset_hash,format=excluded.format,cues_json=excluded.cues_json,plain_text=excluded.plain_text,createdAt=excluded.createdAt").run(track.playlistId, track.assetHash, track.lang, track.source, track.format, cues, plainText, new Date().toISOString());
    return Number(result.lastInsertRowid);
  }

  async reindex(onProgress = () => {}) {
    if (this.running) {
      const state = { processed: 0, total: 0, indexed: 0, skipped: 0, failed: 0, done: true, cancelled: false, error: "Reindex already in progress" };
      onProgress(state);
      return state;
    }
    this.running = true;
    this.cancelled = false;
    const state = { processed: 0, total: 0, indexed: 0, skipped: 0, failed: 0, done: false, cancelled: false };
    try {
      const rows = this.database.db.prepare("SELECT id, hash, title, url FROM playlist ORDER BY createdAt ASC").all();
      state.total = rows.length;
      onProgress({ ...state });
      for (const row of rows) {
        if (this.cancelled) { state.cancelled = true; break; }
        state.currentTitle = row.title;
        state.currentHash = row.hash;
        const existing = this.library?.getSubtitleTracksForPlaylist?.(row.id)?.some((track) => !track.source?.startsWith("local-"));
        if (existing > 0) {
          state.skipped += 1;
          state.processed += 1;
          onProgress({ ...state });
          continue;
        }
        try {
          await this.reindexOne(row.id, row.hash, row.url);
          if ((this.library?.getSubtitleTracksForPlaylist?.(row.id)?.length ?? 0) > 0) state.indexed += 1;
          else state.skipped += 1;
        } catch {
          state.failed += 1;
        }
        state.processed += 1;
        onProgress({ ...state });
      }
    } catch (error) {
      state.error = error.message;
    } finally {
      state.done = true;
      this.running = false;
      this.currentProcess = null;
      onProgress({ ...state });
    }
    return state;
  }

  reindexLibrary(onProgress) { return this.reindex(onProgress); }

  async reindexItem(playlistId) {
    const row = this.database.db.prepare("SELECT id, hash, title, url FROM playlist WHERE id = ?").get(playlistId);
    if (!row) throw new Error("No playlist row found for id " + playlistId);
    this.library.deleteSubtitleTracks(row.id, { keepLocal: true });
    await this.reindexOne(row.id, row.hash, row.url);
    return row;
  }

  reindexOne(playlistId, assetHash, url) {
    return new Promise((resolve, reject) => {
      const args = [url, ...MANIFEST_ARGS];
      const child = this.spawn(this.binary, args, { windowsHide: true, env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
      this.currentProcess = child;
      let stdout = "";
      let stderr = "";
      const lines = [];
      const collect = (stream, chunk) => {
        const text = chunk.toString();
        if (stream === "stdout") stdout += text;
        else stderr += text;
        const source = stream === "stdout" ? stdout : stderr;
        const newline = source.lastIndexOf("\n");
        if (newline === -1) return;
        const complete = source.slice(0, newline);
        if (stream === "stdout") stdout = source.slice(newline + 1);
        else stderr = source.slice(newline + 1);
        for (const line of complete.split("\n")) lines.push(line);
      };
      child.stdout?.on("data", (chunk) => collect("stdout", chunk));
      child.stderr?.on("data", (chunk) => collect("stderr", chunk));
      child.once("error", reject);
      child.once("close", async () => {
        this.currentProcess = null;
        if (stdout.length) for (const line of stdout.split("\n")) lines.push(line);
        if (stderr.length) for (const line of stderr.split("\n")) lines.push(line);
        try {
          for (const raw of lines) {
            const line = raw.trim();
            if (line.startsWith("[subtitles_json]")) await this.handleManifestLine(playlistId, assetHash, line.slice(17), "manual");
            else if (line.startsWith("[autocaps_json]")) await this.handleManifestLine(playlistId, assetHash, line.slice(16), "auto");
          }
          resolve();
        } catch (error) {
          reject(error);
        }
      });
    });
  }

  async handleManifestLine(playlistId, assetHash, text, source) {
    if (!text || text === "NA" || text === "null" || text === "{}") return;
    let manifest;
    try { manifest = JSON.parse(text); } catch { return; }
    if (!manifest || typeof manifest !== "object" || Array.isArray(manifest) || Object.keys(manifest).length === 0) return;
    return this.indexFromManifest({ playlistId, playlistHash: assetHash, assetHash, manifest, source });
  }

  async fetchWithLimit(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetch(url, { signal: controller.signal });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const length = response.headers?.get?.("content-length");
      if (length && Number(length) > MAX_SUBTITLE_BYTES) throw new Error("Subtitle response too large: " + length + " bytes");
      const body = await response.text();
      if (body.length > MAX_SUBTITLE_BYTES) throw new Error("Subtitle body too large: " + body.length + " bytes");
      return body;
    } finally {
      clearTimeout(timer);
    }
  }

  parseSubtitleBody(body, format) {
    switch (String(format || "").toLowerCase()) {
      case "vtt":
      case "srt": return this.parseVttOrSrt(body);
      case "srv3":
      case "ttml": return this.parseXmlLikeSubs(body);
      default: return [];
    }
  }

  tsToMs(hours, minutes, seconds, milliseconds) {
    const h = hours ? parseInt(hours.replace(":", ""), 10) : 0;
    return (h * 3600 + parseInt(minutes, 10) * 60 + parseInt(seconds, 10)) * 1000 + parseInt(milliseconds, 10);
  }

  parseVttOrSrt(body) {
    const cues = [];
    const lines = String(body).replace(/\r\n?/g, "\n").split("\n");
    const pattern = /(?:(\d{1,2}):)?(\d{2}):(\d{2})[.,](\d{3})\s*-->\s*(?:(\d{1,2}):)?(\d{2}):(\d{2})[.,](\d{3})/;
    let index = 0;
    while (index < lines.length) {
      const match = lines[index].match(pattern);
      if (!match) { index += 1; continue; }
      const start = this.tsToMs(match[1], match[2], match[3], match[4]);
      const end = this.tsToMs(match[5], match[6], match[7], match[8]);
      index += 1;
      const parts = [];
      while (index < lines.length && lines[index].trim() !== "") {
        parts.push(lines[index]);
        index += 1;
      }
      const text = this.cleanCueText(parts.join(" "));
      if (text) cues.push({ t_ms: start, end_t_ms: end, text });
    }
    return cues;
  }

  cleanCueText(text) {
    return String(text)
      .replace(/<[^>]+>/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&apos;/g, "'")
      .replace(/&nbsp;/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  parseClockValue(value) {
    const clock = String(value).match(/^(\d{1,2}):(\d{2}):(\d{2})(?:[.,](\d{1,3}))?$/);
    if (clock) {
      const milliseconds = clock[4] ? parseInt(clock[4].padEnd(3, "0").slice(0, 3), 10) : 0;
      return (parseInt(clock[1], 10) * 3600 + parseInt(clock[2], 10) * 60 + parseInt(clock[3], 10)) * 1000 + milliseconds;
    }
    const offset = String(value).match(/^([\d.]+)(h|m|s|ms)$/);
    if (offset) {
      const amount = parseFloat(offset[1]);
      if (offset[2] === "h") return Math.round(amount * 3600 * 1000);
      if (offset[2] === "m") return Math.round(amount * 60 * 1000);
      if (offset[2] === "s") return Math.round(amount * 1000);
      return Math.round(amount);
    }
    return -1;
  }

  parseXmlLikeSubs(body) {
    const cues = [];
    const textPattern = /<text[^>]*\bt="(\d+)"[^>]*\bd="(\d+)"[^>]*>([\s\S]*?)<\/text>/g;
    let match;
    while ((match = textPattern.exec(body)) !== null) {
      const start = parseInt(match[1], 10);
      const duration = parseInt(match[2], 10);
      const text = this.cleanCueText(match[3]);
      if (text && Number.isFinite(start) && Number.isFinite(duration)) cues.push({ t_ms: start, end_t_ms: start + duration, text });
    }
    if (cues.length) return cues;

    const paragraphTimingPattern = /<p[^>]*\bt="(\d+)"[^>]*\bd="(\d+)"[^>]*>([\s\S]*?)<\/p>/g;
    while ((match = paragraphTimingPattern.exec(body)) !== null) {
      const start = parseInt(match[1], 10);
      const duration = parseInt(match[2], 10);
      const text = this.cleanCueText(match[3]);
      if (text && Number.isFinite(start) && Number.isFinite(duration)) cues.push({ t_ms: start, end_t_ms: start + duration, text });
    }
    if (cues.length) return cues;

    const paragraphPattern = /<p[^>]*\bbegin="([^"]+)"[^>]*\bend="([^"]+)"[^>]*>([\s\S]*?)<\/p>/g;
    while ((match = paragraphPattern.exec(body)) !== null) {
      const start = this.parseClockValue(match[1]);
      const end = this.parseClockValue(match[2]);
      const text = this.cleanCueText(match[3]);
      if (text && start >= 0 && end >= start) cues.push({ t_ms: start, end_t_ms: end, text });
    }
    return cues;
  }

  cancel() {
    this.cancelled = true;
    if (this.running && this.currentProcess?.pid) {
      try { this.currentProcess.kill(); } catch {}
    }
  }

  reset() {
    this.cancelled = false;
  }
}

module.exports = { SubtitleIndexer, SUPPORTED, MAX_SUBTITLE_BYTES };
