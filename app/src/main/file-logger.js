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
    this.queue = Promise.resolve();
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

  write(level, values) {
    if (this.disabled) return;
    const line = "[" + new Date().toISOString() + "] [" + String(level).toUpperCase() + "] " +
      values.map(formatValue).join(" ").slice(0, MAX_ENTRY_CHARS) + "\n";
    this.queue = this.queue.then(() => {
      try {
        fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
        this.rotateIfNeeded();
        fs.appendFileSync(this.filePath, line);
      } catch {}
    });
    return this.queue;
  }

  close() { return this.queue; }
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
