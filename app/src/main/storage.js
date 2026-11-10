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

class ElectronStoreAdapter {
  constructor(options = {}) {
    const Conf = require("conf").default;
    this.store = new Conf({
      cwd: options.cwd,
      configName: options.name || "local-storage.lsdb",
      encryptionKey: options.encryptionKey || "local-storage-key-#$@!#j-d0nt-r34lly-c4r3-4b0ut-th1s",
      fileExtension: "",
    });
    if (!fs.existsSync(this.store.path)) this.store.set("__initialized", true);
  }

  get filePath() {
    return this.store.path;
  }

  getItem(key) {
    const value = this.store.get(String(key));
    return value === undefined ? undefined : value;
  }

  setItem(key, value) {
    this.store.set(String(key), value);
    return value;
  }

  removeItem(key) {
    this.store.delete(String(key));
  }

  clear() {
    this.store.clear();
  }
}

module.exports = { LocalStorage, ElectronStoreAdapter };
