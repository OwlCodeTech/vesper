"use strict";

const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

function runCapture(binary, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = (options.spawn || spawn)(binary, args, { windowsHide: true });
    const out = [];
    let err = "";
    child.stdout?.on("data", (chunk) => out.push(chunk));
    child.stderr?.on("data", (chunk) => (err += chunk.toString()));
    child.once("error", reject);
    child.once("close", (code) => {
      if (code === 0) resolve(Buffer.concat(out));
      else reject(new Error(err || binary + " exited with code " + code));
    });
  });
}

async function probeMedia(filePath, options = {}) {
  const binary = options.ffprobeBinary || process.env.STACHER_FFPROBE || "ffprobe";
  const raw = await runCapture(binary, ["-v", "quiet", "-print_format", "json", "-show_format", "-show_streams", "-show_chapters", filePath], options);
  return JSON.parse(raw.toString("utf8") || "{}");
}

function readInfoJson(filePath) {
  const target = filePath.replace(/\.[^.]+$/, "") + ".info.json";
  if (!fs.existsSync(target)) return {};
  try { return JSON.parse(fs.readFileSync(target, "utf8")); } catch { return {}; }
}

function mediaMetadata(probe, info, filePath) {
  const format = probe?.format || {};
  const tags = format.tags || {};
  const video = (probe?.streams || []).find((stream) => stream.codec_type === "video" && !stream.disposition?.attached_pic) || {};
  const duration = Number(format.duration || video.duration || 0) || 0;
  return {
    title: info.title || tags.title || path.basename(filePath, path.extname(filePath)),
    description: info.description || tags.comment || "NA",
    duration: Math.round(duration),
    uploader: info.uploader || info.channel || tags.artist || "",
    thumbnail: info.thumbnail || "",
    url: info.webpage_url || "file://" + filePath.split(String.fromCharCode(92)).join("/"),
    file_size: Number(format.size || 0) || 0,
    bitrate: Number(format.bit_rate || 0) || 0,
    width: Number(video.width || 0) || 0,
    height: Number(video.height || 0) || 0,
    codec: video.codec_name || "",
    container: format.format_name || "",
  };
}

function subtitleLanguage(filePath) {
  const parts = path.basename(filePath).split(".");
  if (parts.length >= 3 && /^[a-z]{2,3}(-[a-zA-Z]{2,})?$/i.test(parts[parts.length - 2])) return parts[parts.length - 2].toLowerCase();
  return "und";
}

async function generateSpriteSheet(options) {
  const { ffmpeg, input, output, duration, columns = 10, rows = 10, onProgress } = options;
  if (!input || !fs.existsSync(input)) throw new Error("Media file does not exist");
  const seconds = Number(duration);
  if (!Number.isFinite(seconds) || seconds <= 0) throw new Error("Media duration is required");
  const frames = columns * rows;
  const interval = seconds / Math.max(1, frames - 1);
  const filter = [
    "scale=160:-2",
    "fps=" + (1 / interval).toFixed(8) + ":start_time=0",
    "select='lt(n," + frames + ")'",
    "tile=" + columns + "x" + rows + ":nb_frames=" + frames + ":padding=2:margin=2",
  ].join(",");
  const target = output || "-";
  const command = new (options.FFmpegCommand || require("./ffmpeg").FFmpegCommand)({
    input,
    output: target,
    itemHash: options.itemHash || "",
    options: ["-t", String(seconds), "-vf", filter, "-frames:v", "1", "-q:v", "2", "-f", "image2pipe", "-vcodec", "mjpeg"],
  });
  const result = await ffmpeg.add(command);
  if (onProgress) onProgress({ percent: 100, interval });
  return { buffer: result.stdout, interval, columns, rows };
}

module.exports = { probeMedia, readInfoJson, mediaMetadata, subtitleLanguage, generateSpriteSheet, runCapture };
