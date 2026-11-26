"use strict";

const fs = require("fs");
const path = require("path");
const { writeJsonFile } = require("../storage/atomic-file");

function isValidUrl(value) {
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
}

class ClipboardUrlWatcher {
  constructor(options) {
    this.readText = options.readText;
    this.clear = options.clear || (() => {});
    this.intervalMs = options.intervalMs ?? 1000;
    this.listener = null;
    this.onUrl = options.onUrl || (() => {});
  }

  isRunning() {
    return this.listener !== null;
  }

  start(onUrl = this.onUrl) {
    this.stop();
    this.clear();
    if (this.listener) return;
    this.listener = setInterval(() => {
      const text = this.readText();
      if (isValidUrl(text)) {
        onUrl(text);
        this.clear();
      }
    }, this.intervalMs);
    if (this.listener.unref) this.listener.unref();
  }

  stop() {
    if (this.listener) clearInterval(this.listener);
    this.listener = null;
  }
}

class JsonCache {
  constructor(filePath) {
    this.filePath = filePath;
    this.cache = {};
    this.load();
  }

  load() {
    try {
      if (fs.existsSync(this.filePath)) this.cache = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
    } catch {
      this.cache = {};
    }
  }

  get(key, fallback) {
    return this.cache[key] !== undefined ? this.cache[key] : fallback;
  }

  set(key, value) {
    this.cache[key] = value;
    writeJsonFile(this.filePath, this.cache, { pretty: true });
  }
}

function renameMediaFile(source, requestedName) {
  const existingExtension = path.extname(source);
  const requestedExtension = path.extname(requestedName);
  const filename = requestedExtension ? requestedName : requestedName + existingExtension;
  const target = path.join(path.dirname(source), filename);
  fs.renameSync(source, target);
  return target;
}

module.exports = { isValidUrl, ClipboardUrlWatcher, JsonCache, renameMediaFile };
