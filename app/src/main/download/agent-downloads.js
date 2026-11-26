"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { DownloadTask } = require("./download");
const { ACTIVE_STATES } = require("./download-history");
const { matchUrlRule } = require("../../renderer/url-rules");

const defaultConfiguration = "default-configuration";
const youtubeHosts = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"]);
const taskIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

class AgentDownloadError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function normalizeVideoUrl(input) {
  const invalidUrl = () => new AgentDownloadError(400, "BAD_REQUEST", "A single YouTube video URL is required.");
  if (typeof input !== "string" || input.length > 4096) throw invalidUrl();
  let url;
  try { url = new URL(input); } catch { throw invalidUrl(); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.port) throw invalidUrl();
  let videoId;
  if (url.hostname === "youtu.be") {
    videoId = url.pathname.match(/^\/([^/]+)\/?$/)?.[1];
  } else if (youtubeHosts.has(url.hostname)) {
    videoId = url.pathname === "/watch"
      ? url.searchParams.get("v")
      : url.pathname.match(/^\/(?:shorts|live)\/([^/]+)\/?$/)?.[1];
  }
  if (!videoId || !/^[A-Za-z0-9_-]{11}$/.test(videoId)) throw invalidUrl();
  return "https://www.youtube.com/watch?v=" + videoId;
}

function existingFile(filePath) {
  if (!filePath) return null;
  try {
    const absolutePath = path.resolve(filePath);
    return fs.statSync(absolutePath).isFile() ? absolutePath : null;
  } catch {
    return null;
  }
}

function jobData(record) {
  const percent = Number(record.status?.percent_complete);
  return {
    id: record.id,
    url: record.url,
    configuration: record.configuration,
    state: record.state,
    phase: record.status?.phase || null,
    percent: Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : 0,
    title: record.title && record.title !== "Unknown" ? record.title : null,
    filePath: record.state === "complete" ? existingFile(record.filename) : null,
    errorCode: record.state === "error" ? record.error_code || "DOWNLOAD_FAILED" : null,
  };
}

function liveRecord(task) {
  return {
    id: task.id,
    url: task.url,
    configuration: task.configuration,
    source: task.source,
    state: task.state,
    title: task.metadata.title,
    filename: task.metadata.filename,
    status: task.status,
    error_code: task.errorCode,
  };
}

function savedRecord(record) {
  return { ...record, state: ACTIVE_STATES.has(record.state) ? "interrupted" : record.state };
}

function hasOption(args, option) {
  return args.some((arg) => arg === option || arg.startsWith(option + "="));
}

class AgentDownloads {
  constructor({ config, library, buildArgs, queue, ytdlp, ffmpegPath, denoPath }) {
    Object.assign(this, { config, library, buildArgs, queue, ytdlp, ffmpegPath, denoPath });
  }

  prepare(rawUrl, url, requestedConfiguration) {
    const configurations = this.config.list();
    if (requestedConfiguration !== undefined && !configurations.includes(requestedConfiguration)) {
      throw new AgentDownloadError(404, "CONFIGURATION_NOT_FOUND", "The download configuration does not exist.");
    }
    const rules = requestedConfiguration === undefined ? this.library.getAllURLDetectionPatterns() : [];
    const configuration = requestedConfiguration
      ?? (matchUrlRule(rawUrl, rules, configurations) || matchUrlRule(url, rules, configurations))?.configuration_name
      ?? defaultConfiguration;
    return { configuration, ...this.buildArgs(this.config.load(configuration)) };
  }

  argumentsFor(args) {
    const result = ["--ignore-config", ...args, "--no-playlist"];
    if (existingFile(this.denoPath) && !hasOption(args, "--no-js-runtimes") && !hasOption(args, "--js-runtimes")) {
      result.push("--js-runtimes", "deno:" + this.denoPath);
    }
    return result;
  }

  async preview({ url: rawUrl, configuration: requestedConfiguration }) {
    const url = normalizeVideoUrl(rawUrl);
    const { configuration, metadata_args } = this.prepare(rawUrl, url, requestedConfiguration);
    const args = this.argumentsFor(metadata_args);
    let info;
    try {
      info = await this.ytdlp.getMediaInfo(url, args, { signal: AbortSignal.timeout(30_000) });
    } catch {}
    if (!info?.title) throw new AgentDownloadError(502, "PREVIEW_FAILED", "Vesper could not read the video metadata.");
    return { url, configuration, title: info.title, uploader: info.uploader || null, duration: info.duration || null };
  }

  submit({ url: rawUrl, configuration: requestedConfiguration, requestId }) {
    const url = normalizeVideoUrl(rawUrl);
    if (requestId !== undefined && (typeof requestId !== "string" || !taskIdPattern.test(requestId))) {
      throw new AgentDownloadError(400, "BAD_REQUEST", "requestId must be a UUID.");
    }
    const id = requestId?.toLowerCase();
    const previous = id && this.find(id);
    if (previous) {
      if (previous.source !== "agent" || previous.url !== url
          || (requestedConfiguration !== undefined && previous.configuration !== requestedConfiguration)) {
        throw new AgentDownloadError(409, "REQUEST_CONFLICT", "The request ID already belongs to another download.");
      }
      return { created: false, job: jobData(previous) };
    }
    if (id && this.queue.downloadQueue.some((task) => task.id === id)) {
      throw new AgentDownloadError(409, "REQUEST_CONFLICT", "The cleared download ID is still in use. Submit with a new request ID.");
    }
    const { configuration, args } = this.prepare(rawUrl, url, requestedConfiguration);
    const downloadArgs = this.argumentsFor(args);
    if (existingFile(this.ffmpegPath) && !hasOption(args, "--ffmpeg-location")) {
      downloadArgs.push("--ffmpeg-location", this.ffmpegPath);
    }
    const task = new DownloadTask({ id, url, configuration, arguments: downloadArgs });
    task.source = "agent";
    this.queue.addDownload(task);
    return { created: true, job: jobData(liveRecord(task)) };
  }

  find(id) {
    const live = this.queue.downloadQueue.find((task) => task.id === id && !task.metadata.is_cleared);
    if (live) return liveRecord(live);
    const record = this.queue.historyStore?.find(id);
    return record ? savedRecord(record) : null;
  }

  status(id) {
    const record = this.find(id.toLowerCase());
    if (record?.source !== "agent") throw new AgentDownloadError(404, "NOT_FOUND", "The download task was not found.");
    return jobData(record);
  }

  list() {
    const live = this.queue.downloadQueue.filter((task) => !task.metadata.is_cleared).map(liveRecord).reverse();
    const ids = new Set(live.map((record) => record.id));
    const history = (this.queue.historyStore?.list() || []).filter((record) => !ids.has(record.id)).map(savedRecord);
    return [...live, ...history].filter((record) => record.source === "agent").map(jobData);
  }
}

module.exports = { AgentDownloads, AgentDownloadError, taskIdPattern };
