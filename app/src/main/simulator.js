"use strict";

const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { EventEmitter } = require("events");

const IMAGE_EXTENSIONS = [".png", ".jpg", ".jpeg", ".webp", ".gif"];

// 模拟下载：与 DownloadTask 使用同样的事件（change / progress），便于在没有网络时检查界面。
class SimulatedDownload extends EventEmitter {
  constructor(options = {}) {
    super();
    this.id = crypto.randomUUID();
    this.mode = options.mode === "playlist" ? "playlist" : "single";
    this.fixtureDir = options.fixtureDir !== undefined ? options.fixtureDir : null;
    this.useFixture = options.useFixture === true;
    this.log = [];
    this.items = options.items || [
      { title: "Simulated Item 1", filename: "simulated-1.mp4", totalBytes: 10 * 1024 * 1024 },
      { title: "Simulated Item 2", filename: "simulated-2.mp4", totalBytes: 12 * 1024 * 1024 },
    ];
    this.state = "ready";
    this.sub_state = "downloading_video";
    this.metadata = { id: this.id, title: "", filename: "", thumbnail: "", is_cleared: false };
    this.status = { percent_complete: 0, current_download: 0, total_downloads: this.mode === "playlist" ? this.items.length : 1, speed: "~", eta: "~", total: "~", filename: "" };
    this.timer = null;
  }

  getProgressState() { return { metadata: { id: this.metadata.id }, hash: this.id, state: this.state, status: { ...this.status } }; }
  getState() { return { metadata: { ...this.metadata }, sub_state: this.sub_state, hash: this.id, file_count: 0, playlist_items: [], status: { ...this.status }, state: this.state, log: [...this.log] }; }
  appendLog(message) { this.log.push(message); this.emit("log", message); }

  resolveFixtureDir(appPath = null) {
    const relative = path.join("faux-db", "faux-data", "echos-of-lumina");
    const candidates = [];
    if (appPath) candidates.push(path.join(appPath, relative));
    candidates.push(path.join(process.cwd(), relative));
    return candidates.find((candidate) => fs.existsSync(candidate)) || null;
  }

  loadItemsFromFixture(dir, downloadsPath) {
    const items = [];
    for (const name of fs.readdirSync(dir)) {
      if (!name.toLowerCase().endsWith(".json") || name.startsWith("_")) continue;
      const base = name.slice(0, -5);
      const thumb = IMAGE_EXTENSIONS.map((ext) => path.join(dir, base + ext)).find((candidate) => fs.existsSync(candidate));
      let meta = {};
      try { meta = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")); } catch { continue; }
      const title = typeof meta.title === "string" && meta.title.trim() ? meta.title : base;
      const bytes = 90000000 + Math.floor(Math.random() * 80000000);
      const safeTitle = title.replace(/[\\/:*?"<>|]+/g, "_");
      items.push({
        title,
        thumbnail: thumb ? "local://" + thumb : "NA",
        filename: path.join(downloadsPath, safeTitle + ".mp4"),
        playlist_index: Number.isFinite(meta.playlist_index) ? meta.playlist_index : items.length + 1,
        total: (bytes / 1048576).toFixed(1) + "MiB",
        totalBytes: bytes,
      });
    }
    items.sort((a, b) => a.playlist_index - b.playlist_index);
    return this.mode === "single" ? items.slice(0, 1) : items;
  }

  start() {
    const run = () => {
      if (this.useFixture === true && this.fixtureDir === null) {
        this.appendLog("[Simulation] Fixture data not found (faux-db is dev-only and excluded from production builds).");
        this.state = "error";
        this.emit("change");
        return;
      }
      const visible = this.mode === "playlist" ? this.items : this.items.slice(0, 1);
      const first = visible[0];
      this.metadata.title = this.mode === "playlist"
        ? first.title + " (" + visible.length + " items)"
        : first.title;
      this.metadata.item_count = visible.length;
      this.metadata.filename = first.filename;
      this.status.total_downloads = visible.length;
      this.status.current_download = 1;
      this.status.filename = first.filename;
      this.state = "downloading";
      this.emit("change");
      const tick = () => {
        if (this.state !== "downloading") return;
        this.status.percent_complete = Math.min(100, this.status.percent_complete + 25);
        if (this.status.percent_complete >= 100) { this.state = "complete"; this.emit("change"); }
        else this.emit("progress", this);
        if (this.state === "complete") { clearInterval(this.timer); this.timer = null; }
      };
      return new Promise((resolve) => {
        this.timer = setInterval(tick, 20);
        const doneCheck = setInterval(() => {
          if (["complete", "error", "canceled", "paused"].includes(this.state)) {
            clearInterval(this.timer);
            clearInterval(doneCheck);
            this.timer = null;
            resolve();
          }
        }, 20);
      });
    };
    return run();
  }
  pause() { if (this.timer) clearInterval(this.timer); this.timer = null; this.state = "paused"; this.emit("change"); }
  cancel() { if (this.timer) clearInterval(this.timer); this.state = "canceled"; this.emit("change"); }
  restart() {
    this.state = "ready";
    this.status.percent_complete = 0;
    this.metadata = { ...this.metadata, title: "", filename: "", is_cleared: false };
    this.status.current_download = 0;
    return this.start();
  }
  clear() { this.metadata.is_cleared = true; this.emit("change"); }
}

module.exports = { SimulatedDownload };
