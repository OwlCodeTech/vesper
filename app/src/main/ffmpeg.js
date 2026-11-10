"use strict";

const { spawn } = require("child_process");
const path = require("path");

class FFmpegCommand {
  constructor(options) {
    this.input = options.input;
    this.output = options.output;
    this.options = options.options || [];
    this.inputArgs = options.inputArgs || [];
    this.itemHash = options.itemHash || "";
    this.totalDuration = Number(options.totalDuration || 0);
    this.onProgress = options.onProgress || null;
    this.process = null;
    this.kill = () => this.process?.kill();
  }
}

class FFmpegManager {
  constructor(options = {}) {
    this.binary = options.binary || "ffmpeg";
    this.probeBinary = options.probeBinary || "ffprobe";
    this.spawn = options.spawn || spawn;
    this.queue = [];
    this.running = null;
    this.commands = new Map();
    this.hwAccelCache = null;
    this.lastOutput = null;
  }

  static defaultSuffix(options) {
    const ext = options.outputFormat || "mp4";
    if (["mp3", "m4a", "opus", "vorbis", "wav", "flac", "aac"].includes(ext)) return "-audio";
    if (ext === "gif") return "-gif";
    if (options.trim) return "-clip";
    return "-converted";
  }

  static buildOutputPath(input, options) {
    const suffix = options.outputSuffix ?? FFmpegManager.defaultSuffix(options);
    return input.replace(/(\.[\w\d_-]+)$/i, suffix + "." + (options.outputFormat || "mp4"));
  }

  isRunning() {
    return this.running !== null;
  }

  getQueueLength() {
    return this.queue.length;
  }

  add(command) {
    this.queue.push(command);
    this.commands.set(command.itemHash, command);
    return new Promise((resolve, reject) => {
      command.resolve = resolve;
      command.reject = reject;
      if (!this.running) this.processNext();
    });
  }

  processNext() {
    const command = this.queue[0];
    if (!command) return;
    this.running = command;
    const args = [...command.inputArgs, "-i", command.input, ...command.options, command.output];
    const child = this.spawn(this.binary, args, { windowsHide: true });
    command.process = child;
    let stderr = "";
    let stdout = "";
    let progressTail = "";
    child.stdout?.on("data", (chunk) => (stdout += chunk.toString("binary")));
    child.stderr?.on("data", (chunk) => {
      const text = chunk.toString();
      stderr += text;
      if (!command.onProgress) return;
      progressTail = (progressTail + text).slice(-4096);
      const times = [...progressTail.matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)];
      if (!times.length) return;
      const latest = times[times.length - 1];
      const currentTime = Number(latest[1]) * 3600 + Number(latest[2]) * 60 + Number(latest[3]);
      const speedMatch = [...progressTail.matchAll(/speed=\s*([\d.]+x)/g)].pop();
      command.onProgress({ currentTime, speed: speedMatch ? speedMatch[1] : "" });
    });
    child.once("error", (error) => this.finish(command, error));
    child.once("close", (code) => {
      command.stdout = Buffer.from(stdout, "binary");
      this.lastOutput = command.stdout;
      this.finish(command, code === 0 ? null : new Error(stderr || "FFmpeg exited with code " + code));
    });
  }

  finish(command, error) {
    this.queue.shift();
    this.commands.delete(command.itemHash);
    this.running = null;
    if (error) command.reject(error); else command.resolve({ ok: true, stdout: command.stdout || Buffer.alloc(0) });
    this.processNext();
  }

  cancelByItemHash(hash) {
    const command = this.commands.get(hash);
    if (!command) return false;
    const index = this.queue.indexOf(command);
    if (index >= 0) this.queue.splice(index, 1);
    command.kill();
    command.reject?.(new Error("FFmpeg command canceled."));
    this.commands.delete(hash);
    if (this.running === command) this.running = null;
    if (!this.running) this.processNext();
    return true;
  }

  async verify(binary = this.binary) {
    return new Promise((resolve) => {
      const child = this.spawn(binary, ["-version"], { windowsHide: true });
      let output = "";
      child.stdout?.on("data", (chunk) => (output += chunk.toString()));
      child.once("error", () => resolve(false));
      child.once("close", (code) => resolve(code === 0 && /ffmpeg version/i.test(output)));
    });
  }

  async getHardwareAcceleration() {
    if (this.hwAccelCache) return this.hwAccelCache;
    if (process.platform === "darwin") this.hwAccelCache = { inputArgs: [], videoCodec: "h264_videotoolbox" };
    else this.hwAccelCache = { inputArgs: [], videoCodec: "libx264" };
    return this.hwAccelCache;
  }
}

module.exports = { FFmpegManager, FFmpegCommand };
