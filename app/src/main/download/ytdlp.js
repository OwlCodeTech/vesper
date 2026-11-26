"use strict";

const { spawn } = require("child_process");
const { EventEmitter } = require("events");
const { killProcessTree } = require("./process-tree");
const { classifyErrorCode } = require("../../renderer/error-codes");
const { prepareBrowserCookieArgs } = require("./browser-cookies");

class DownloadError extends Error {
  constructor(message, task, options = {}) {
    super(message);
    this.name = this.constructor.name;
    this.downloadId = task?.metadata?.id;
    this.type = options.type || "unknown_error";
    this.code = options.code;
    // errorCode 是给界面用的分类（LOGIN_REQUIRED、NETWORK 等），code 仍是进程退出码。
    this.errorCode = options.errorCode || classifyErrorCode(message);
    this.download = task;
  }
}
class FFmpegError extends DownloadError { constructor(message, task) { super(message, task, { type: "ffmpeg_error" }); } }
class AccessError extends DownloadError { constructor(message, task) { super(message, task, { type: "access_error" }); } }
class NoCookiesError extends DownloadError { constructor(message, task) { super(message, task, { type: "no_cookies_error" }); } }
class FilePermissionError extends DownloadError { constructor(message, task) { super(message, task, { type: "file_permission_error" }); } }
class FormatUnavailableError extends DownloadError { constructor(message, task) { super(message, task, { type: "format_unavailable_error" }); } }
class CorruptConfigurationError extends DownloadError { constructor(message, task) { super(message, task, { type: "corrupt_configuration" }); } }

const PROGRESS_TEMPLATE_FLAG = "--progress-template";
const PROGRESS_TEMPLATE = "download:[vesper] %(progress._percent_str)s,%(progress._speed_str)s,%(progress._eta_str)s,%(progress._total_bytes_str)s,%(progress.status)s,%(progress._elapsed_str)s,%(progress.filename)s]";
const PROGRESS_DELTA = ["--progress-delta", "0.5"];
const AFTER_MOVE_PRINT = ["--print", "after_move:[final] %(filepath)s", "--print", "after_move:[playlist_data] \"%(id)s,,%(playlist_title)s,,%(playlist_id)s,,%(playlist_index)s,,%(title)s,,%(thumbnail)s,,%(description)s,,%(url)s,,%(filename)s,,%(webpage_url)s,,%(n_entries)s,,%(uploader)s,,%(uploader_id)s,,%(uploader_url)s,,%(license)s,,%(creators)s,,%(creator)s,,%(timestamp)s,,%(upload_date)s,,%(release_date)s,,%(release_timestamp)s,,%(release_year)s,,%(modified_timestamp)s,,%(modified_date)s,,%(channel)s,,%(channel_id)s,,%(channel_url)s,,%(channel_follower_count)s,,%(channel_is_verified)s,,%(location)s,,%(duration)s,,%(view_count)s,,%(like_count)s,,%(dislike_count)s,,%(repost_count)s,,%(average_rating)s,,%(comment_count)s,,%(age_limit)s,,%(categories)s,,%(tags)s,,%(cast)s,,%(heatmap)s\"", "--print", "after_move:[subtitles_json] %(subtitles)j", "--print", "after_move:[autocaps_json] %(automatic_captions)j", "--no-quiet", "--replace-in-metadata", "id,playlist_title,playlist_id,playlist_index,title,thumbnail,description,url,filename,webpage_url,n_entries,uploader,uploader_id,uploader_url,license,creators,creator,timestamp,upload_date,release_date,release_timestamp,release_year,modified_timestamp,modified_date,channel,channel_id,channel_url,channel_follower_count,channel_is_verified,location,duration,view_count,like_count,dislike_count,repost_count,average_rating,comment_count,age_limit,categories,tags,cast,heatmap", "\n", "{BR}", "--replace-in-metadata", "id,playlist_title,playlist_id,playlist_index,title,thumbnail,description,url,filename,webpage_url,n_entries,uploader,uploader_id,uploader_url,license,creators,creator,timestamp,upload_date,release_date,release_timestamp,release_year,modified_timestamp,modified_date,channel,channel_id,channel_url,channel_follower_count,channel_is_verified,location,duration,view_count,like_count,dislike_count,repost_count,average_rating,comment_count,age_limit,categories,tags,cast,heatmap", "\"", "'"];

class YtDlpExecutor {
  constructor(options = {}) {
    this.binary = options.binary || "yt-dlp";
    this.spawn = options.spawn || spawn;
    this.killSpawn = options.killSpawn;
    this.prepareCookieArgs = options.prepareCookieArgs;
  }

  setBinary(binary) {
    if (binary) this.binary = binary;
    return this.binary;
  }

  isFileUrl(url) {
    return typeof url === "string" && url.startsWith("file://");
  }

  applyBatchFile(task) {
    const filePath = task.url.replace("file://", "");
    if (!task.arguments.includes("--batch-file")) task.arguments.push("--batch-file", filePath);
    return filePath;
  }

  start(task) {
    const hasTemplate = task.arguments.includes(PROGRESS_TEMPLATE_FLAG);
    const isBatch = this.isFileUrl(task.url);
    if (isBatch) this.applyBatchFile(task);
    const target = isBatch ? [] : [task.url];
    const args = hasTemplate
      ? [...target, ...task.arguments, "--encoding", "utf-8"]
      : [...target, PROGRESS_TEMPLATE_FLAG, PROGRESS_TEMPLATE, ...task.arguments, ...PROGRESS_DELTA, ...AFTER_MOVE_PRINT, "--encoding", "utf-8"];
    task.appendLog(this.binary + " " + args.map((arg) => (String(arg).includes(" ") ? JSON.stringify(arg) : arg)).join(" "));
    const cookiePreparer = this.prepareCookieArgs !== undefined
      ? this.prepareCookieArgs
      : (this.spawn === spawn ? prepareBrowserCookieArgs : null);
    const preparedCookies = cookiePreparer ? cookiePreparer(args) : { args, cleanup: () => {} };
    const cleanupCookies = typeof preparedCookies?.cleanup === "function" ? preparedCookies.cleanup : () => {};
    const spawnArgs = Array.isArray(preparedCookies?.args) ? preparedCookies.args : args;
    const env = { ...process.env, PYTHONIOENCODING: "utf-8" };
    delete env.VESPER_AGENT_API_TOKEN;
    let child;
    try {
      child = this.spawn(this.binary, spawnArgs, { windowsHide: true, env });
    } catch (error) {
      cleanupCookies();
      throw error;
    }
    child.stdout?.setEncoding?.("utf8");
    child.stderr?.setEncoding?.("utf8");
    let stdout = "";
    let stderr = "";
    let outBuf = "";
    let errBuf = "";
    const done = new Promise((resolve, reject) => {
      const consume = (chunk, isStdout) => {
        const text = chunk.toString();
        if (isStdout) stdout += text; else stderr += text;
        const combined = (isStdout ? outBuf : errBuf) + text;
        const lines = combined.split(/[\r\n]+/);
        const rest = lines.pop();
        if (isStdout) outBuf = rest; else errBuf = rest;
        for (const line of lines) {
          if (line.trim()) this.parseLine(task, line.trim());
        }
      };
      child.stdout?.on("data", (chunk) => consume(chunk, true));
      child.stderr?.on("data", (chunk) => consume(chunk, false));
      child.once("error", (error) => {
        cleanupCookies();
        reject(error);
      });
      child.once("close", (code, signal) => {
        cleanupCookies();
        for (const rest of [outBuf, errBuf]) {
          if (rest && rest.trim()) this.parseLine(task, rest.trim());
        }
        if (task.state === "paused" || task.state === "canceled") {
          resolve({ metadata: task.metadata, status: task.status, code, signal });
          return;
        }
        if (code === 0) {
          resolve({ metadata: task.metadata, status: task.status, code, signal, stdout, stderr });
        } else {
          reject(this.classifyError(stderr || stdout || ("yt-dlp exited with code " + code), task, code));
        }
      });
    });
    return { done, kill: (signal) => killProcessTree(child, signal, { spawn: this.killSpawn }), child };
  }

  async runCustom(binary, args, task) {
    const child = this.spawn(binary, args, { windowsHide: true });
    task.appendLog(binary + " " + args.join(" "));
    return new Promise((resolve, reject) => {
      let stderr = "";
      child.stderr?.on("data", (chunk) => (stderr += chunk.toString()));
      child.once("error", reject);
      child.once("close", (code) => (code === 0 ? resolve({ code }) : reject(new Error(stderr || binary + " exited with code " + code))));
    });
  }

  classifyError(message, task, code) {
    const lower = String(message).toLowerCase();
    if (lower.includes("ffmpeg")) return new FFmpegError(message, task);
    if (lower.includes("'nonetype' object has no attribute 'lower'")) return new FFmpegError(String(message) + " (potential)", task);
    if (lower.includes("http error 403") || lower.includes("http error 401")) return new AccessError(message, task);
    if (lower.includes("--cookies") || lower.includes("cookie database")) return new NoCookiesError(message, task);
    if (lower.includes("operation not permitted") || lower.includes("permission denied")) return new FilePermissionError(message, task);
    if (lower.includes("requested format is not available")) return new FormatUnavailableError(message, task);
    return new DownloadError(message, task, { code });
  }

  parseLine(task, line) {
    task.appendLog(line);
    const lower = line.toLowerCase();
    if (line.startsWith("[final]")) {
      const finalPath = line.slice("[final]".length).trim();
      if (finalPath && finalPath !== "NA") {
        task.metadata.filename = finalPath;
        task.status.filename = finalPath;
        task.metadata.direct_url = "local://" + finalPath.split(String.fromCharCode(92)).join("/");
      }
      return;
    }
    if (line.startsWith("[subtitles_json]")) {
      this.parseSubtitleManifest(task, line, "manual");
      return;
    }
    if (line.startsWith("[autocaps_json]")) {
      this.parseSubtitleManifest(task, line, "auto");
      return;
    }    if (line.startsWith("[playlist_data]")) {
      this.parsePlaylistData(task, line);
      return;
    }
    if (line.startsWith("[metadata]")) {
      this.parseMetadata(task, line);
      return;
    }
    if (lower.includes("downloading item") && lower.includes("of")) {
      const match = lower.match(/(\d+).*?of\s+(\d+)/);
      if (match) {
        const current = Number(match[1]);
        const total = Number(match[2]);
        if (current !== Number(task.status.current_download)) {
          task.status.percent_complete = 0;
          task.status.speed = "~";
          task.status.eta = "~";
          task.status.total = "~";
          task.status.filename = "";
        }
        task.status.current_download = current;
        task.status.total_downloads = total;
      }
      return;
    }
    if (lower.includes("extracting url:")) {
      const parts = line.split(" ");
      const candidate = parts[parts.length - 1].trim();
      if (candidate.startsWith("http") || candidate.startsWith("www")) task.lastSeenUrl = candidate;
      if (!task.status.phase) {
        task.status.phase = "parsing";
        task.emitProgress?.();
      }
      return;
    }
    if (lower.includes("downloading webpage") || lower.includes("downloading tv client config") || lower.includes("downloading player")) {
      if (task.status.phase !== "downloading" && task.status.phase !== "merging") {
        task.status.phase = "parsing";
        task.emitProgress?.();
      }
      return;
    }
    if (
      lower.startsWith("[merger]") ||
      lower.startsWith("[extractaudio]") ||
      lower.startsWith("[videoconvertor]") ||
      lower.startsWith("[ffmpeg") ||
      lower.startsWith("[embedsubtitle]") ||
      lower.startsWith("[fixup") ||
      lower.startsWith("[movefiles]") ||
      lower.startsWith("[modifychapters]") ||
      lower.startsWith("[sponsorblock]")
    ) {
      task.status.phase = "merging";
      task.emitProgress?.();
      return;
    }
    if (lower.includes("downloading comment api json")) {
      task.subState = "downloading_comments";
      const tail = line.split(" ").pop() || "";
      if (tail.startsWith("(") && tail.endsWith(")")) {
        const ratio = tail.slice(1, -1).replace("~", "").split("/");
        if (ratio.length === 2) {
          const done = Number.parseInt(ratio[0], 10);
          const total = Number.parseInt(ratio[1], 10);
          if (total > 0) task.status.percent_complete = Number(((done / total) * 100).toFixed(2));
          task.emitProgress?.();
        }
      }
      return;
    }
    if (lower.startsWith("[download]") || lower.startsWith("[vesper]") || lower.startsWith("[stacher]")) {
      task.status.phase = "downloading";
      this.parseProgress(task, line);
      return;
    }
    if (lower.startsWith("[metadataparser]") || lower.startsWith("warning: cannot replace in field")) return;
    if (lower.startsWith("error")) {
      if (!lower.includes("http error 416")) task.activeError = this.classifyError(line, task);
    }
  }

  parseSubtitleManifest(task, line, source) {
    const text = line.slice(line.indexOf(']') + 1).trim();
    if (!text || text === 'NA' || text === 'null' || text === '{}') return;
    let manifest;
    try { manifest = JSON.parse(text); } catch { return; }
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest) || Object.keys(manifest).length === 0) return;
    task.subtitleManifests = task.subtitleManifests || [];
    task.subtitleManifests.push({ source, manifest, seenUrl: task.lastSeenUrl || task.url });
  }

  parsePlaylistData(task, line) {
    const payload = line.slice("[playlist_data]".length).trim().replace(/^"|"$/g, "");
    const fields = ["id","playlist_title","playlist_id","playlist_index","title","thumbnail","description","url","filename","webpage_url","n_entries","uploader","uploader_id","uploader_url","license","creators","creator","timestamp","upload_date","release_date","release_timestamp","release_year","modified_timestamp","modified_date","channel","channel_id","channel_url","channel_follower_count","channel_is_verified","location","duration","view_count","like_count","dislike_count","repost_count","average_rating","comment_count","age_limit","categories","tags","cast","heatmap"];
    const values = payload.split(",,", fields.length);
    const item = {};
    fields.forEach((field, index) => { item[field] = values[index] && values[index] !== "NA" ? values[index] : ""; });
    const url = item.webpage_url || item.url;
    if (!url) return;
    item.url = url;
    item.playlist_index = item.playlist_index ? Number.parseInt(item.playlist_index, 10) : task.playlistItems.length + 1;
    item.title = item.title || item.id || "Unknown";
    if (!item.playlist_id && (!task.metadata.title || task.metadata.title === "Unknown")) task.metadata.title = item.title;
    task.playlistItems.push(item);
    task.status.total_downloads = Number.parseInt(item.n_entries, 10) || task.status.total_downloads;
    task.emit("playlist_item_complete", task, item);
  }

  parseMetadata(task, line) {
    const payload = line.replace(/^\[metadata\]\s*/, "");
    const parts = payload.split(",,");
    if (parts.length >= 3) {
      if (parts[0] && parts[0] !== "NA") task.metadata.title = parts[0];
      if (parts[1] && parts[1] !== "NA") task.metadata.thumbnail = parts[1];
      if (parts[2] && parts[2] !== "NA") task.metadata.filename = parts[2];
      if (parts[3] && parts[3] !== "NA") task.metadata.direct_url = parts[3];
      if (parts[4] && parts[4] !== "NA") task.metadata.item_count = Number.parseInt(parts[4], 10);
      if (parts[5] && parts[5] !== "NA") task.metadata.is_live = parts[5] === "true";
      if (parts[6] && parts[6] !== "NA") task.metadata.live_status = parts[6];
    }
  }

  parseProgress(task, line) {
    const progressPrefix = line.startsWith("[vesper]") ? "[vesper]" : (line.startsWith("[stacher]") ? "[stacher]" : null);
    if (progressPrefix) {
      const payload = line.slice(progressPrefix.length).trim();
      const [percentRaw, speed, eta, total, statusText, elapsed, filenameRaw] = payload.split(",");
      const percent = parseFloat(percentRaw);
      if (Number.isFinite(percent)) {
        const count = Number(task.status.download_count) || 0;
        task.status.download_count = percentRaw.trim() === "100.0%" ? count + 1 : count;
        task.status.percent_complete = percent;
      }
      if (speed !== undefined) task.status.speed = speed.trim();
      if (eta !== undefined) task.status.eta = eta.trim();
      if (total !== undefined) task.status.total = total.trim();
      if (statusText !== undefined) task.status.status = statusText.trim();
      if (elapsed !== undefined) task.status.elapsed = elapsed.trim();
      if (filenameRaw !== undefined) {
        const filename = filenameRaw.replace(/\]\s*$/, "").trim();
        if (filename) task.status.filename = filename;
      }
      task.emitProgress?.();
      return;
    }
    const percent = line.match(/(\d+(?:\.\d+)?)%/);
    if (percent) task.status.percent_complete = Number(percent[1]);
    const speed = line.match(/at\s+([^\s]+\/s)/i);
    if (speed) task.status.speed = speed[1];
    const eta = line.match(/ETA\s+([0-9:]+)/i);
    if (eta) task.status.eta = eta[1];
    const total = line.match(/of\s+~?\s*([^\s]+)/i);
    if (total) task.status.total = total[1];
    if (percent || speed || eta) task.emitProgress?.();
  }
}

module.exports = {
  YtDlpExecutor,
  PROGRESS_TEMPLATE_FLAG,
  PROGRESS_TEMPLATE,
  PROGRESS_DELTA,
  DownloadError,
  FFmpegError,
  AccessError,
  NoCookiesError,
  FilePermissionError,
  FormatUnavailableError,
  CorruptConfigurationError,
};
