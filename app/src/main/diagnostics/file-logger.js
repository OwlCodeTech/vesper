"use strict";

const fs = require("fs");
const path = require("path");
const os = require("os");

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_ENTRY_CHARS = 4000;

function formatValue(value) {
  if (value instanceof Error) return value.stack || value.message || String(value);
  if (typeof value === "string") return value;
  try { return JSON.stringify(value); } catch { return String(value); }
}

class FileLogger {
  constructor(filePath, options = {}) {
    this.filePath = filePath;
    this.maxBytes = Number(options.maxBytes) || MAX_BYTES;
    this.disabled = !filePath;
    this.pending = [];
    this.waiters = [];
    this.queue = Promise.resolve();
    this.timer = null;
    this.flushDelayMs = Math.max(10, Number(options.flushDelayMs) || 100);
  }

  rotateIfNeeded() {
    try {
      if (fs.existsSync(this.filePath) && fs.statSync(this.filePath).size > this.maxBytes) {
        const backup = this.filePath + ".1";
        try { fs.rmSync(backup, { force: true }); } catch {}
        fs.renameSync(this.filePath, backup);
      }
    } catch {}
  }

  flush() {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    if (this.pending.length) {
      const lines = this.pending.join("");
      this.pending = [];
      this.queue = this.queue.then(() => {
        try {
          fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
          this.rotateIfNeeded();
          fs.appendFileSync(this.filePath, lines);
        } catch {}
      });
    }
    const waiters = this.waiters;
    this.waiters = [];
    this.queue = this.queue.then(() => { for (const resolve of waiters) resolve(); });
    return this.queue;
  }

  write(level, values) {
    if (this.disabled) return;
    const line = "[" + new Date().toISOString() + "] [" + String(level).toUpperCase() + "] " +
      values.map(formatValue).join(" ").slice(0, MAX_ENTRY_CHARS) + "\n";
    this.pending.push(line);
    // 批量落盘，避免下载高峰时每条日志都同步阻塞主进程。
    const completion = new Promise((resolve) => this.waiters.push(resolve));
    if (!this.timer) this.timer = setTimeout(() => { this.timer = null; this.flush(); }, this.flushDelayMs);
    return completion;
  }

  close() { return this.flush(); }
}

function createLogger(filePath, options = {}) {
  const logger = new FileLogger(filePath, options);
  logger.write("info", ["logger started", { version: process.versions.electron || null, platform: process.platform }]);
  return logger;
}

function defaultLogPath(homeDir = os.homedir()) {
  return path.join(homeDir, ".vesper", "logs", "vesper.log");
}

module.exports = { FileLogger, createLogger, defaultLogPath, formatValue, MAX_BYTES };
