"use strict";

const { randomUUID } = require("node:crypto");
const { spawn } = require("node:child_process");
const fs = require("node:fs/promises");
const path = require("node:path");
const { killProcessTree } = require("../download/process-tree");
const { isMediaFile } = require("../library/media-path-expand");
const { mediaKind } = require("../../renderer/media-kind");
const { translateSubtitles } = require("./subtitle-translation");

const modes = new Set(["original", "translated", "bilingual"]);
const outputs = new Set(["srt", "soft", "hard"]);
const maxSubtitleBytes = 5 * 1024 * 1024;
const timePattern = "([0-9]{2,6}):([0-5][0-9]):([0-5][0-9])[,.]([0-9]{3})";
const cueTiming = new RegExp(`^${timePattern}\\s+-->\\s+${timePattern}(?:\\s+.*)?$`);

function timestamp([hours, minutes, seconds, millis]) {
  return ((Number(hours) * 60 + Number(minutes)) * 60 + Number(seconds)) * 1000 + Number(millis);
}

function formatTime(ms) {
  const seconds = Math.floor(ms / 1000);
  const clock = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  return clock.map((part) => String(part).padStart(2, "0")).join(":") + "," + String(ms % 1000).padStart(3, "0");
}

function parseSrt(body) {
  const normalized = body.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
  if (!normalized) throw new Error("未生成有效字幕。请检查音轨中是否含有清晰语音，或检查 SRT 文件内容。");
  return normalized.split(/\n[ \t]*\n+/).map((block, offset) => {
    const lines = block.split("\n");
    if (/^\d+$/.test(lines[0].trim())) lines.shift();
    const match = (lines.shift() || "").trim().match(cueTiming);
    const text = lines.join("\n").trim();
    if (!match || !text) throw new Error(`第 ${offset + 1} 条 SRT 字幕格式不正确。`);
    const start = timestamp(match.slice(1, 5));
    const end = timestamp(match.slice(5, 9));
    if (end <= start) throw new Error(`第 ${offset + 1} 条 SRT 字幕时间无效。`);
    return { t_ms: start, end_t_ms: end, text };
  });
}

function renderSrt(cues) {
  return cues.map(({ t_ms, end_t_ms, text }, offset) =>
    `${offset + 1}\n${formatTime(t_ms)} --> ${formatTime(end_t_ms)}\n${text}\n`).join("\n");
}

function jobError(status, code, message) {
  return Object.assign(new Error(message), { status, code });
}

function normalizeOptions({ filename, subtitlePath, mode = "original", output = "srt", language = "auto" }) {
  if (typeof filename !== "string" || !path.isAbsolute(filename) || !isMediaFile(filename) ||
      mediaKind(filename) === "image" ||
      (subtitlePath !== undefined && (typeof subtitlePath !== "string" || !path.isAbsolute(subtitlePath) || !/\.srt$/i.test(subtitlePath))) ||
      !modes.has(mode) || !outputs.has(output) || typeof language !== "string" || !/^(?:auto|[a-z]{2,3})$/.test(language)) {
    throw jobError(400, "BAD_REQUEST", "请选择有效的音视频、UTF-8 SRT 或字幕处理选项。");
  }
  if ((mediaKind(filename) === "audio" || /\.mka$/i.test(filename)) && output !== "srt") {
    throw jobError(400, "BAD_REQUEST", "音频文件仅支持导出外挂 SRT 字幕。");
  }
  return { filename, subtitlePath, mode, output, language };
}

async function localFile(filePath, errorText) {
  try {
    const resolved = await fs.realpath(filePath);
    const stat = await fs.stat(resolved);
    if (!stat.isFile()) throw new Error(errorText);
    return { resolved, stat };
  } catch { throw new Error(errorText); }
}

async function readSubtitle(filePath) {
  const { resolved, stat } = await localFile(filePath, "找不到 SRT 字幕文件。");
  if (stat.size > maxSubtitleBytes) throw new Error("SRT 字幕文件超过 5 MiB。");
  const bytes = await fs.readFile(resolved);
  let body;
  try { body = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { throw new Error("SRT 字幕需要使用 UTF-8 编码。"); }
  return parseSrt(body);
}

function runProcess(binary, args, { cwd, signal, label, onOutput }) {
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const env = { ...process.env };
    delete env.VESPER_AGENT_API_TOKEN;
    const child = spawn(binary, args, { cwd, windowsHide: true, env, stdio: ["ignore", "pipe", "pipe"] });
    const kill = () => killProcessTree(child);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    let output = "";
    let details = "";
    child.stdout.on("data", (chunk) => { output = (output + chunk).slice(-256 * 1024); });
    child.stderr.on("data", (chunk) => {
      details = (details + chunk).slice(-1200);
      onOutput?.(details);
    });
    child.once("error", (error) => reject(new Error(`${label}无法启动（${error.code || "进程错误"}）。`)));
    child.once("close", (code) => {
      signal.removeEventListener("abort", kill);
      if (signal.aborted) reject(signal.reason);
      else if (code !== 0) reject(new Error(`${label}失败。${details.trim()}`));
      else resolve(output);
    });
    signal.addEventListener("abort", kill, { once: true });
  });
}

async function publishOutput(source, directory, basename, suffix) {
  for (let number = 1; number <= 1000; number++) {
    const target = path.join(directory, basename + (number > 1 ? ` (${number})` : "") + suffix);
    try {
      await fs.copyFile(source, target, require("node:fs").constants.COPYFILE_EXCL);
      return target;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  }
  throw new Error("已有太多同名字幕结果，请整理输出目录。");
}

class SubtitleProcessor {
  constructor({ ffmpegPath, whisperCli, whisperModel, translationModel, index, run = runProcess, translate = translateSubtitles }) {
    Object.assign(this, { ffmpegPath, whisperCli, whisperModel, translationModel, index, run, translate });
  }

  async process(options, signal, progress) {
    const { filename, subtitlePath, mode, output, language } = options;
    const media = await localFile(filename, "找不到源音视频文件。");
    const directory = path.dirname(media.resolved);
    const basename = path.basename(media.resolved, path.extname(media.resolved));
    const binary = this.ffmpegPath();
    const cwd = await fs.mkdtemp(path.join(directory, ".vesper-subtitle-"));
    const published = [];
    try {
      signal.throwIfAborted();
      const processOptions = (label) => ({ cwd, signal, label });
      if (!subtitlePath) {
        if (!this.whisperCli || !this.whisperModel) {
          throw new Error("语音转写需要配置本机 VESPER_WHISPER_CLI 和 VESPER_WHISPER_MODEL。");
        }
        const cli = await localFile(path.resolve(this.whisperCli), "找不到 whisper-cli 程序。");
        const model = await localFile(path.resolve(this.whisperModel), "找不到 Whisper 模型文件。");
        signal.throwIfAborted();
        progress("audio", 5);
        await this.run(binary, ["-hide_banner", "-loglevel", "error", "-nostdin", "-copyts", "-start_at_zero",
          "-protocol_whitelist", "file", "-i", media.resolved, "-map", "0:a:0", "-af", "aresample=async=1:first_pts=0",
          "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", "speech.wav"], processOptions("提取音轨"));
        progress("transcribing", 20);
        await this.run(cli.resolved, ["-m", model.resolved, "-f", "speech.wav", "-l", language, "-osrt", "-of", "source", "-pp"], {
          ...processOptions("语音转写"), onOutput: (text) => {
            const percent = /progress\s*=\s*(\d+)%/g;
            const last = Array.from(text.matchAll(percent)).at(-1);
            if (last) progress("transcribing", 20 + Math.min(Number(last[1]), 100) * 0.4);
          },
        });
      }

      signal.throwIfAborted();
      let cues = await readSubtitle(subtitlePath || path.join(cwd, "source.srt"));
      if (mode !== "original") {
        progress("translating", 60);
        const translations = await this.translate(cues, {
          model: this.translationModel, signal, onProgress: (fraction) => progress("translating", 60 + fraction * 24),
        });
        cues = cues.map((cue, index) => ({ ...cue, text: translations[index] + (mode === "bilingual" ? "\n" + cue.text : "") }));
      }

      signal.throwIfAborted();
      progress("exporting", 85);
      const suffix = { original: ".original", translated: ".zh-Hans", bilingual: ".bilingual.zh-Hans" }[mode];
      const stagedSubtitle = path.join(cwd, "caption.srt");
      await fs.writeFile(stagedSubtitle, renderSrt(cues), "utf8");
      const stagedVideo = await this.exportVideo(binary, media.resolved, output, processOptions);
      signal.throwIfAborted();
      const subtitleFile = await publishOutput(stagedSubtitle, directory, basename, suffix + ".srt");
      published.push(subtitleFile);
      const videoPath = stagedVideo
        ? await publishOutput(path.join(cwd, stagedVideo), directory, basename, suffix + ".subtitled" + path.extname(stagedVideo))
        : null;
      if (videoPath) published.push(videoPath);
      signal.throwIfAborted();
      progress("indexing", 98);
      let warning;
      try {
        this.index?.(filename, {
          lang: mode === "original" ? (language === "auto" ? "und" : language) : "zh-Hans",
          source: { original: "local-original", translated: "local-translated", bilingual: "local-bilingual" }[mode],
          format: "srt", cues,
        }, media.resolved);
      } catch { warning = "字幕文件已生成，媒体库索引写入失败。"; }
      return { subtitlePath: subtitleFile, videoPath, ...(warning && { warning }) };
    } catch (error) {
      await Promise.all(published.map((file) => fs.unlink(file).catch(() => {})));
      throw error;
    } finally {
      await fs.rm(cwd, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
    }
  }

  async exportVideo(binary, filename, output, processOptions) {
    if (output === "srt") return null;
    const input = ["-hide_banner", "-loglevel", "error", "-nostdin", "-protocol_whitelist", "file", "-i", filename];
    const streams = ["-map", "0:V:0", "-map", "0:a?"];
    if (output === "hard") {
      const style = process.platform === "win32" ? ":force_style='FontName=Microsoft YaHei'" : "";
      await this.run(binary, [...input, ...streams, "-vf", `subtitles=caption.srt${style}`, "-c:v", "libx264",
        "-pix_fmt", "yuv420p", "-c:a", "aac", "-movflags", "+faststart", "result.mp4"], processOptions("烧录硬字幕"));
      return "result.mp4";
    }
    const probe = binary.replace(/ffmpeg(\.exe)?$/i, "ffprobe$1");
    const probeOutput = await this.run(probe, ["-v", "error", "-protocol_whitelist", "file", "-select_streams", "s",
      "-show_entries", "stream=codec_name", "-of", "json", filename], processOptions("读取字幕轨"));
    const parsedProbe = JSON.parse(probeOutput || "{}");
    const subtitleStreams = Array.isArray(parsedProbe?.streams) ? parsedProbe.streams : [];
    const convertText = subtitleStreams.flatMap(({ codec_name }, index) =>
      ["mov_text", "text"].includes(codec_name) ? [`-c:s:${index}`, "srt"] : []);
    await this.run(binary, [...input, "-i", "caption.srt", ...streams, "-map", "0:s?", "-map", "1:s:0",
      "-c", "copy", ...convertText, "result.mkv"], processOptions("封装软字幕"));
    return "result.mkv";
  }
}

class SubtitleJobs {
  constructor(processor) {
    this.processor = processor;
    this.active = null;
    this.agent = new Map();
  }

  run(options, onProgress = () => {}, hash) {
    const input = normalizeOptions(options);
    if (this.active) throw jobError(409, "SUBTITLES_BUSY", "已有字幕任务正在运行，请等待或取消。");
    const controller = new AbortController();
    const active = { hash, controller, cancelable: true };
    this.active = active;
    return this.processor.process(input, controller.signal, (phase, percent) => {
      if (phase === "indexing") active.cancelable = false;
      onProgress(phase, percent);
    }).finally(() => { this.active = null; });
  }

  submit(options) {
    const id = randomUUID();
    const job = { id, state: "running", phase: null, percent: 0, result: null, error: null };
    const done = this.run(options, (phase, percent) => Object.assign(job, { phase, percent }), id);
    if (this.agent.size >= 100) this.agent.delete(this.agent.keys().next().value);
    this.agent.set(id, job);
    done.then(
      (result) => Object.assign(job, { state: "complete", percent: 100, result }),
      (error) => Object.assign(job, error.name === "AbortError" ? { state: "canceled" } : { state: "error", error: error.message }),
    );
    return { ...job };
  }

  status(id) { return this.agent.has(id) ? { ...this.agent.get(id) } : null; }

  cancel(id) {
    if (!this.agent.has(id)) return null;
    this.cancelByHash(id);
    return this.status(id);
  }

  cancelByHash(hash) {
    if (!this.active?.cancelable || this.active.hash !== hash) return false;
    this.active.controller.abort();
    return true;
  }

  stop() { this.active?.controller.abort(); }
}

module.exports = { SubtitleJobs, SubtitleProcessor, parseSrt, renderSrt };
