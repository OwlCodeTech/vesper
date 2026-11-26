"use strict";

const fs = require("fs");
const path = require("path");
const { atomicWriteFile } = require("./atomic-file");

class LocalStorage {
  constructor(filePath) {
    this.filePath = filePath;
    this.values = {};
    if (fs.existsSync(filePath)) {
      try { this.values = JSON.parse(fs.readFileSync(filePath, "utf8")); } catch { this.values = {}; }
    }
  }

  save() {
    atomicWriteFile(this.filePath, JSON.stringify(this.values), { encoding: "utf8" });
  }

  getItem(key) {
    return Object.prototype.hasOwnProperty.call(this.values, key) ? this.values[key] : undefined;
  }

  setItem(key, value) {
    this.values[key] = value;
    this.save();
    return value;
  }

  removeItem(key) {
    delete this.values[key];
    this.save();
  }

  clear() {
    this.values = {};
    this.save();
  }
}

function readDotPath(object, key) {
  if (!object || typeof object !== "object") return undefined;
  if (Object.prototype.hasOwnProperty.call(object, key)) return object[key];
  let current = object;
  for (const segment of String(key).split(".")) {
    if (current === null || current === undefined || typeof current !== "object" || !Object.prototype.hasOwnProperty.call(current, segment)) {
      return undefined;
    }
    current = current[segment];
  }
  return current;
}

class ElectronStoreAdapter {
  constructor(options = {}) {
    const Conf = require("conf").default;
    this.store = new Conf({
      cwd: options.cwd,
      configName: options.name || "local-storage.lsdb",
      encryptionKey: options.encryptionKey || "local-storage-key-#$@!#j-d0nt-r34lly-c4r3-4b0ut-th1s",
      fileExtension: "",
    });
    this.snapshot = null;
    this.cacheSignature = null;
    if (!fs.existsSync(this.store.path)) this.store.set("__initialized", true);
  }

  get filePath() {
    return this.store.path;
  }

  readSignature() {
    try {
      const stat = fs.statSync(this.store.path);
      return `${stat.mtimeMs}:${stat.size}`;
    } catch {
      return null;
    }
  }

  loadSnapshot() {
    const signature = this.readSignature();
    if (this.snapshot && signature && signature === this.cacheSignature) return this.snapshot;
    this.snapshot = this.store.store || {};
    this.cacheSignature = signature;
    return this.snapshot;
  }

  getItem(key) {
    const value = readDotPath(this.loadSnapshot(), String(key));
    return value === undefined ? undefined : value;
  }

  setItem(key, value) {
    this.store.set(String(key), value);
    this.snapshot = null;
    this.cacheSignature = null;
    return value;
  }

  removeItem(key) {
    this.store.delete(String(key));
    this.snapshot = null;
    this.cacheSignature = null;
  }

  clear() {
    this.store.clear();
    this.snapshot = null;
    this.cacheSignature = null;
  }
}

module.exports = { LocalStorage, ElectronStoreAdapter };
