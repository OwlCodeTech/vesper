"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const { generateSpriteSheet } = require("./media-tools");

const CODECS = {
  mp4: { videoCodec: "libx264", audioCodec: "aac", audioBitrate: "192k", isAudioOnly: false },
  mkv: { videoCodec: "libx264", audioCodec: "aac", audioBitrate: "192k", isAudioOnly: false },
  webm: { videoCodec: "libvpx-vp9", audioCodec: "libopus", audioBitrate: "128k", isAudioOnly: false },
  avi: { videoCodec: "libx264", audioCodec: "aac", audioBitrate: "192k", isAudioOnly: false },
  mov: { videoCodec: "libx264", audioCodec: "aac", audioBitrate: "192k", isAudioOnly: false },
  mp3: { audioCodec: "libmp3lame", audioBitrate: "192k", isAudioOnly: true },
  flac: { audioCodec: "flac", audioBitrate: "", isAudioOnly: true },
  wav: { audioCodec: "pcm_s16le", audioBitrate: "", isAudioOnly: true },
  aac: { audioCodec: "aac", audioBitrate: "192k", isAudioOnly: true },
  ogg: { audioCodec: "libvorbis", audioBitrate: "192k", isAudioOnly: true },
  gif: { audioCodec: "aac", audioBitrate: "", isAudioOnly: false, extraArgs: ["-an"] },
};

class FfmpegTools {
  constructor(options = {}) {
    this.ffmpeg = options.ffmpeg;
    this.FFmpegCommand = options.FFmpegCommand;
    this.FFmpegManager = options.FFmpegManager;
    this.database = options.database;
    this.library = options.library;
    this.thumbnailService = options.thumbnailService || null;
    this.previewEnabled = options.previewEnabled || (() => true);
    this.deriveTags = options.deriveTags || (() => true);
    this.spawn = options.spawn || spawn;
    this.ffprobeBinary = options.ffprobeBinary || (this.ffmpeg?.binary || "").replace(/ffmpeg(\.[a-z]+)?$/i, "ffprobe$1") || "ffprobe";
    this.hwAccelCache = null;
  }

  sendProgress(sender, payload) {
    sender?.send?.("ffmpeg:progress", payload);
  }

  getSetting(name) {
    try {
      return this.database?.getLibrarySetting?.(name) || null;
    } catch {
      return null;
    }
  }

  getDefaultSuffix(options) {
    const codec = CODECS[options.outputFormat];
    if (!codec) return "-converted";
    if (codec.isAudioOnly) return "-audio";
    if (options.outputFormat === "gif") return "-gif";
    if (options.trim) return "-clip";
    return "-converted";
  }

  buildOutputPath(input, options) {
    const suffix = options.outputSuffix ?? this.getDefaultSuffix(options);
    return input.replace(/(\.[\w\d_-]+)$/i, suffix + "." + options.outputFormat);
  }

  testEncoder(encoder) {
    return new Promise((resolve) => {
      try {
        const binary = this.ffmpeg.binary;
        const child = this.spawn(binary, ["-f", "lavfi", "-i", "nullsrc=s=16x16:d=0.01", "-c:v", encoder, "-f", "null", "-"], { windowsHide: true });
        const timer = setTimeout(() => { child.kill(); resolve(false); }, 5000);
        child.on("close", (code) => { clearTimeout(timer); resolve(code === 0); });
        child.on("error", () => { clearTimeout(timer); resolve(false); });
      } catch {
        resolve(false);
      }
    });
  }

  async getHwAccelArgs() {
    const setting = this.getSetting("useHardwareAcceleration");
    if (!setting || setting.value !== true) return { inputArgs: [], videoCodec: "libx264" };
    if (this.hwAccelCache) return this.hwAccelCache;
    let result = { inputArgs: [], videoCodec: "libx264" };
    if (process.platform === "darwin") result = { inputArgs: [], videoCodec: "h264_videotoolbox" };
    else if (process.platform === "win32") {
      if (await this.testEncoder("h264_nvenc")) result = { inputArgs: [], videoCodec: "h264_nvenc" };
      else if (await this.testEncoder("h264_qsv")) result = { inputArgs: [], videoCodec: "h264_qsv" };
    } else if (process.platform === "linux") {
      if (await this.testEncoder("h264_vaapi")) result = { inputArgs: ["-hwaccel", "vaapi", "-hwaccel_output_format", "vaapi"], videoCodec: "h264_vaapi" };
      else if (await this.testEncoder("h264_nvenc")) result = { inputArgs: [], videoCodec: "h264_nvenc" };
    }
    this.hwAccelCache = result;
    return result;
  }

  async runTool(sender, tool, item, options) {
    try {
      switch (tool) {
        case "repair": return await this.repair(sender, item);
        case "generate_spritesheet": return await this.generateSpritesheet(sender, item);
        case "convert_to_mp4": return await this.convert(sender, item, { outputFormat: "mp4", audioCodec: "aac", audioBitrate: "192k", outputSuffix: "-converted" });
        case "convert":
          if (!options) throw new Error("ConversionOptions required for 'convert' tool");
          return await this.convert(sender, item, options);
        case "verifyFfmpeg": return await this.ffmpeg.verify(process.env.STACHER_FFMPEG || this.ffmpeg.binary);
        case "remux":
          if (!options) throw new Error("RemuxOptions required for 'remux' tool");
          return await this.remux(sender, item, options);
        case "compose":
          if (!options) throw new Error("ComposeOptions required for 'compose' tool");
          return await this.compose(sender, item, options);
        default: throw new Error("Unknown tool: " + tool);
      }
    } catch (error) {
      throw new Error("Failed to run tool " + tool + ": " + error.message);
    }
  }

  async convert(sender, item, options) {
    const toolName = "convert";
    try {
      if (!item || !item.filename) throw new Error("Invalid item or filename");
      const input = decodeURIComponent(item.filename);
      const output = options.outputPath ? options.outputPath : this.buildOutputPath(input, options);
      const codec = CODECS[options.outputFormat];
      if (!codec) throw new Error("Unsupported output format: " + options.outputFormat);
      const requestedVideoCodec = options.videoCodec ?? codec.videoCodec;
      const audioCodec = options.audioCodec ?? codec.audioCodec;
      const audioBitrate = options.audioBitrate ?? codec.audioBitrate;
      const needsHwAccel = !codec.isAudioOnly && options.outputFormat !== "gif" && requestedVideoCodec === "libx264";
      let videoCodec = requestedVideoCodec;
      const inputArgs = [];
      if (needsHwAccel) {
        const hw = await this.getHwAccelArgs();
        inputArgs.push(...hw.inputArgs);
        videoCodec = hw.videoCodec;
      }

      const outputArgs = [];
      const audioExtensions = [".mp3", ".wav", ".m4a", ".opus", ".flac", ".ogg", ".aac"];
      const inputIsAudio = audioExtensions.some((ext) => input.toLowerCase().endsWith(ext));
      const supportsCoverArt = ["mp3", "flac", "ogg"].includes(options.outputFormat);
      const customCover = !!(options.customMetadata?.thumbnailPath && supportsCoverArt && codec.isAudioOnly);
      let tempCover = null;
      let coverInputIndex = null;
      if (customCover) {
        let coverPath = options.customMetadata.thumbnailPath;
        if (coverPath.startsWith("data:")) {
          const base64 = coverPath.replace(/^data:image\/\w+;base64,/, "");
          coverPath = path.join(os.tmpdir(), "vesper-thumb-" + Date.now() + ".jpg");
          fs.writeFileSync(coverPath, Buffer.from(base64, "base64"));
          tempCover = coverPath;
        }
        inputArgs.push("-i", coverPath);
        coverInputIndex = "1";
      }
      if (options.trim && !options.trim.precise) {
        const duration = options.trim.endTime - options.trim.startTime;
        inputArgs.push("-ss", String(options.trim.startTime), "-t", String(duration));
      }

      const index = coverInputIndex || "0";
      if (codec.isAudioOnly) {
        if (customCover) {
          outputArgs.push("-map", index + ":a", "-map", "0:0", "-c:v:0", "mjpeg", "-disposition:v:0", "attached_pic");
          if (!options.stripMetadata) outputArgs.push("-map_metadata", index);
        } else if (!options.stripMetadata && supportsCoverArt && inputIsAudio) {
          outputArgs.push("-map", index + ":a", "-map", index + ":v?", "-c:v", "copy", "-disposition:v", "attached_pic");
        } else {
          outputArgs.push("-vn");
        }
        outputArgs.push("-c:a", audioCodec);
        if (audioBitrate) outputArgs.push("-b:a", audioBitrate);
      } else if (options.outputFormat === "gif") {
        const fps = options.gifFps ?? 10;
        const width = options.gifWidth ?? 480;
        outputArgs.push("-filter_complex", "fps=" + fps + ",scale=" + width + ":-1:flags=lanczos[scaled];[scaled]split[a][b];[b]palettegen=stats_mode=diff[p];[a][p]paletteuse=dither=floyd_steinberg");
        outputArgs.push("-an");
      } else {
        if (!options.stripMetadata) {
          outputArgs.push("-map", index + ":v", "-map", index + ":a");
          outputArgs.push("-map", index + ":s?", "-c:s", "copy");
        }
        if (videoCodec) outputArgs.push("-c:v", videoCodec);
        outputArgs.push("-c:a", audioCodec);
        if (audioBitrate) outputArgs.push("-b:a", audioBitrate);
        if (options.videoBitrate) outputArgs.push("-b:v", options.videoBitrate);
        if (options.resolution) outputArgs.push("-s", options.resolution);
        if (options.framerate) outputArgs.push("-r", String(options.framerate));
      }
      if (audioCodec === "aac") outputArgs.push("-strict", "experimental");
      if (options.trim && options.trim.precise) outputArgs.push("-ss", String(options.trim.startTime), "-to", String(options.trim.endTime));
      if (options.stripMetadata) outputArgs.push("-map_metadata", "-1");
      if (options.customMetadata) {
        if (options.customMetadata.title) outputArgs.push("-metadata", "title=" + options.customMetadata.title);
        if (options.customMetadata.artist) outputArgs.push("-metadata", "artist=" + options.customMetadata.artist);
      }
      if (codec.extraArgs) outputArgs.push(...codec.extraArgs);
      outputArgs.push("-y");

      let totalDuration = Number(item.duration || 0);
      if (options.trim) totalDuration = options.trim.endTime - options.trim.startTime;
      this.sendProgress(sender, { itemHash: item.hash, toolName, state: "starting", percent: 0, speed: "", statusText: "Starting conversion..." });
      await this.ffmpeg.add(new this.FFmpegCommand({
        input, output, inputArgs, options: outputArgs, itemHash: item.hash, totalDuration,
        onProgress: (progress) => {
          const percent = totalDuration > 0 ? Math.min(99, Math.round(progress.currentTime / totalDuration * 100)) : 0;
          this.sendProgress(sender, { itemHash: item.hash, toolName, state: "running", percent, speed: progress.speed, statusText: percent + "%" + (progress.speed ? " - " + progress.speed : "") });
        },
      }));
      if (tempCover && tempCover.startsWith(os.tmpdir())) {
        try { fs.unlinkSync(tempCover); } catch {}
      }
      this.sendProgress(sender, { itemHash: item.hash, toolName, state: "complete", percent: 100, speed: "", statusText: "Conversion complete" });
      // 第 14 节：处理结果作为新文件入库，原媒体记录继续指向原文件。
      await this.importResult(sender, item, output, { type: options.trim ? "trim" : (codec.isAudioOnly ? "audio" : (options.outputFormat === "gif" ? "gif" : "convert")), params: options });
      return output;
    } catch (error) {
      this.sendProgress(sender, { itemHash: item?.hash, toolName, state: "error", percent: 0, speed: "", statusText: "Error: " + error.message });
      throw new Error("Failed to convert: " + error.message);
    }
  }

  async remux(sender, item, options = {}) {
    const toolName = "remux";
    try {
      if (!item || !item.filename) throw new Error("Invalid item or filename");
      const outputFormat = String(options.outputFormat || "mkv").toLowerCase();
      if (!["mp4", "mkv", "mov"].includes(outputFormat)) throw new Error("Unsupported remux container: " + outputFormat);
      const input = decodeURIComponent(item.filename);
      const output = options.outputPath || this.buildOutputPath(input, { outputFormat, outputSuffix: "-remux" });
      const args = ["-map", "0", "-c", "copy", "-map_metadata", "0"];
      if (outputFormat === "mp4") args.push("-movflags", "+faststart");
      args.push("-y");
      const totalDuration = Number(item.duration || 0);
      this.sendProgress(sender, { itemHash: item.hash, toolName, state: "starting", percent: 0, speed: "", statusText: "Starting remux..." });
      await this.ffmpeg.add(new this.FFmpegCommand({
        input, output, options: args, itemHash: item.hash, totalDuration,
        onProgress: (progress) => {
          const percent = totalDuration > 0 ? Math.min(99, Math.round(progress.currentTime / totalDuration * 100)) : 0;
          this.sendProgress(sender, { itemHash: item.hash, toolName, state: "running", percent, speed: progress.speed, statusText: percent + "%" + (progress.speed ? " - " + progress.speed : "") });
        },
      }));
      this.sendProgress(sender, { itemHash: item.hash, toolName, state: "complete", percent: 100, speed: "", statusText: "Remux complete" });
      await this.importResult(sender, item, output, { type: "remux", params: { outputFormat } });
      return output;
    } catch (error) {
      this.sendProgress(sender, { itemHash: item?.hash, toolName, state: "error", percent: 0, speed: "", statusText: "Error: " + error.message });
      throw new Error("Failed to remux: " + error.message);
    }
  }

  async hasAudioStream(filePath) {
    try {
      const { probeMedia } = require("./media-tools");
      const probe = await probeMedia(filePath, { ffprobeBinary: this.ffprobeBinary, spawn: this.spawn });
      return Array.isArray(probe.streams) && probe.streams.some((stream) => stream.codec_type === "audio");
    } catch { return false; }
  }

  async compose(sender, item, options = {}) {
    const toolName = "compose";
    try {
      if (!item || !item.filename) throw new Error("Base video is required");
      if (!options.overlayPath) throw new Error("Overlay media is required");
      const base = decodeURIComponent(item.filename);
      const overlayPath = decodeURIComponent(options.overlayPath);
      if (!require("fs").existsSync(overlayPath)) throw new Error("Overlay media does not exist");
      const duration = Number(item.duration || 0);
      const startTime = Math.max(0, Number(options.startTime) || 0);
      const endTime = options.endTime === undefined || options.endTime === null || options.endTime === ""
        ? (duration > 0 ? duration : 0)
        : Math.max(startTime, Number(options.endTime) || 0);
      const hasExplicitEnd = options.endTime !== undefined && options.endTime !== null && options.endTime !== "";
      if (hasExplicitEnd && endTime <= startTime) throw new Error("Overlay end time must be after start time");
      const widthPercent = Math.min(90, Math.max(5, Number(options.widthPercent) || 30));
      const positions = {
        "top-right": "W-w-20:20",
        "top-left": "20:20",
        "bottom-right": "W-w-20:H-h-20",
        "bottom-left": "20:H-h-20",
        center: "(W-w)/2:(H-h)/2",
      };
      const position = positions[options.position] || positions["top-right"];
      const [x, y] = position.split(":");
      const output = options.outputPath || this.buildOutputPath(base, { outputFormat: "mp4", outputSuffix: "-pip" });
      const enable = endTime > startTime ? ":" + "enable='between(t," + startTime + "," + endTime + ")'" : "";
      const mixOverlayAudio = options.mixOverlayAudio === true || options.mixOverlayAudio === "true";
      const baseVolume = Math.min(200, Math.max(0, Number(options.baseVolume ?? 100))) / 100;
      const overlayVolume = Math.min(200, Math.max(0, Number(options.overlayVolume ?? 100))) / 100;
      let audioFilter = "";
      let audioMap = "0:a?";
      if (mixOverlayAudio) {
        const [baseHasAudio, overlayHasAudio] = await Promise.all([this.hasAudioStream(base), this.hasAudioStream(overlayPath)]);
        if (!overlayHasAudio) throw new Error("Overlay has no audio stream to mix");
        if (baseHasAudio) {
          audioFilter = ";[0:a]volume=" + baseVolume.toFixed(3) + "[ba];[1:a]volume=" + overlayVolume.toFixed(3) + "[oa];[ba][oa]amix=inputs=2:duration=first:dropout_transition=2[a]";
          audioMap = "[a]";
        } else {
          audioFilter = ";[1:a]volume=" + overlayVolume.toFixed(3) + "[a]";
          audioMap = "[a]";
        }
      }
      const filter = "[1:v]scale=iw*" + (widthPercent / 100).toFixed(3) + ":-2[ov];[0:v][ov]overlay=" + x + ":" + y + enable + ":eof_action=pass[v]" + audioFilter;
      const args = ["-filter_complex", filter, "-map", "[v]", "-map", audioMap, "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", "-y"];
      this.sendProgress(sender, { itemHash: item.hash, toolName, state: "starting", percent: 0, speed: "", statusText: "Starting multi-track compose..." });
      await this.ffmpeg.add(new this.FFmpegCommand({
        input: base, output, inputArgs: ["-i", overlayPath], options: args, itemHash: item.hash, totalDuration: duration,
        onProgress: (progress) => {
          const percent = duration > 0 ? Math.min(99, Math.round(progress.currentTime / duration * 100)) : 0;
          this.sendProgress(sender, { itemHash: item.hash, toolName, state: "running", percent, speed: progress.speed, statusText: percent + "%" + (progress.speed ? " - " + progress.speed : "") });
        },
      }));
      this.sendProgress(sender, { itemHash: item.hash, toolName, state: "complete", percent: 100, speed: "", statusText: "Compose complete" });
      await this.importResult(sender, item, output, { type: "compose", params: { overlayPath, startTime, endTime, position: options.position || "top-right", widthPercent, mixOverlayAudio, baseVolume: Math.round(baseVolume * 100), overlayVolume: Math.round(overlayVolume * 100) } });
      return output;
    } catch (error) {
      this.sendProgress(sender, { itemHash: item?.hash, toolName, state: "error", percent: 0, speed: "", statusText: "Error: " + error.message });
      throw new Error("Failed to compose: " + error.message);
    }
  }

  async repair(sender, item) {
    try {
      if (!item || !item.filename) throw new Error("Invalid item or filename");
      const input = decodeURIComponent(item.filename);
      const output = input.replace(/(\.[\w\d_-]+)$/i, "_repaired$1");
      const args = ["-err_detect", "ignore_err", "-c", "copy", "-y"];
      const totalDuration = Number(item.duration || 0);
      this.sendProgress(sender, { itemHash: item.hash, toolName: "repair", state: "starting", percent: 0, speed: "", statusText: "Starting repair..." });
      await this.ffmpeg.add(new this.FFmpegCommand({
        input, output, options: args, itemHash: item.hash, totalDuration,
        onProgress: (progress) => {
          const percent = totalDuration > 0 ? Math.min(99, Math.round(progress.currentTime / totalDuration * 100)) : 0;
          this.sendProgress(sender, { itemHash: item.hash, toolName: "repair", state: "running", percent, speed: progress.speed, statusText: percent + "%" + (progress.speed ? " - " + progress.speed : "") });
        },
      }));
      this.sendProgress(sender, { itemHash: item.hash, toolName: "repair", state: "complete", percent: 100, speed: "", statusText: "Repair complete" });
      await this.importResult(sender, item, output, { type: "repair", params: {} });
      return output;
    } catch (error) {
      this.sendProgress(sender, { itemHash: item?.hash, toolName: "repair", state: "error", percent: 0, speed: "", statusText: "Error: " + error.message });
      throw new Error("Failed to repair file: " + error.message);
    }
  }

  async importResult(sender, item, output, derived = {}) {
    try {
      const { MediaImporter } = require("../library/media-importer");
      const importer = new MediaImporter({ library: this.library, ffmpeg: this.ffmpeg, FFmpegCommand: this.FFmpegCommand, thumbnailService: this.thumbnailService, previewEnabled: this.previewEnabled, deriveTags: this.deriveTags });
      const saved = await importer.import({
        configuration: item.configuration || "default-configuration",
        filePath: output,
        skipExisting: true,
        skipVideoPreviews: true,
        sourceHash: item.hash || null,
        derivedType: derived.type || "convert",
        derivedParams: derived.params || null,
        generatedAt: new Date().toISOString(),
      });
      sender?.send?.("db:libraryItemImported", saved?.item || saved);
    } catch (error) {
      sender?.send?.("ffmpeg:progress", { itemHash: item.hash, toolName: "import", state: "error", percent: 100, statusText: "文件已生成，但入库失败：" + error.message });
    }
  }

  async generateSpritesheet(sender, item) {
    try {
      if (!item || !item.filename) throw new Error("Invalid item or filename");
      const result = await generateSpriteSheet({
        ffmpeg: this.ffmpeg,
        input: decodeURIComponent(item.filename),
        duration: item.duration,
        itemHash: item.hash,
        FFmpegCommand: this.FFmpegCommand,
      });
      this.library?.saveSpriteSheet?.(item.hash, result.buffer, result.interval, result.columns, result.rows);
      sender?.send?.("db:updateLibraryItem", item);
      return item.filename;
    } catch (error) {
      throw new Error("Failed to generate spritesheet: " + error.message);
    }
  }
}

module.exports = { FfmpegTools, CODECS };
