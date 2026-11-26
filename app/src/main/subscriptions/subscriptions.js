"use strict";

const fs = require("fs");
const path = require("path");
const { atomicWriteFile, readJsonFile } = require("../storage/atomic-file");

const UNIT_FACTORS = { minutes: 1, hours: 60, days: 1440 };

function periodMs(subscription) {
  const factor = UNIT_FACTORS[subscription.intervalUnit] ?? UNIT_FACTORS.days;
  return Number(subscription.interval) * 60000 * factor;
}

function classify(subscription, now = Date.now(), staleDivisor = 4) {
  const elapsed = now - Number(subscription.lastDownload || 0);
  const period = periodMs(subscription);
  if (elapsed > period) return "due";
  if (elapsed > period / staleDivisor) return "stale";
  return "uptodate";
}

function normalizeSubscription(value) {
  if (!value || typeof value !== "object") throw new Error("Invalid subscription");
  const id = String(value.id || "").trim();
  const name = String(value.name || "").trim();
  const url = String(value.url || "").trim();
  if (!id || !name || !url) throw new Error("Subscription id, name and url are required");
  let parsed;
  try { parsed = new URL(url); } catch { throw new Error("Subscription url must be a valid http(s) URL"); }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") throw new Error("Subscription url must use http or https");
  const hasInterval = value.interval !== undefined && value.interval !== null && value.interval !== "";
  const interval = hasInterval ? Number(value.interval) : 1;
  if (!Number.isFinite(interval) || interval <= 0) throw new Error("Subscription interval must be a positive number");
  const intervalUnit = value.intervalUnit || "days";
  if (!Object.prototype.hasOwnProperty.call(UNIT_FACTORS, intervalUnit)) throw new Error("Invalid subscription interval unit");
  return { ...value, id, name, url, interval, intervalUnit };
}

function validateImported(value) {
  if (!Array.isArray(value)) throw new Error("Invalid file format");
  try {
    return value.map((item) => normalizeSubscription(item));
  } catch {
    throw new Error("Invalid file format");
  }
}

class SubscriptionStore {
  constructor(directory, options = {}) {
    this.directory = directory;
    this.filePath = path.join(directory, "subscriptions.json");
    this.subscriptions = [];
    this.intervalMs = options.intervalMs ?? 5 * 60 * 1000;
    this.timer = null;
    this.onDue = options.onDue || (() => {});
    this.onError = options.onError || ((error) => console.error("[subscriptions] check failed:", error));
    this.checking = false;
    fs.mkdirSync(directory, { recursive: true });
    this.deserialize();
  }

  start(onDue = this.onDue) {
    this.stop();
    this.onDue = onDue;
    this.timer = setInterval(() => this.tick(), this.intervalMs);
    if (this.timer.unref) this.timer.unref();
    return this.timer;
  }

  // 一次检查：上一轮还没跑完时跳过，避免同一订阅被重复下载；异常写日志而不是吞掉。
  async tick() {
    if (this.checking) return { skipped: true };
    this.checking = true;
    try {
      const dueItems = this.due();
      if (dueItems.length) await this.onDue(dueItems);
      return { skipped: false, count: dueItems.length };
    } catch (error) {
      this.onError(error);
      return { skipped: false, error };
    } finally {
      this.checking = false;
    }
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  isRunning() {
    return this.timer !== null;
  }

  deserialize() {
    this.subscriptions = readJsonFile(this.filePath, []);
    if (!Array.isArray(this.subscriptions)) this.subscriptions = [];
    return this.subscriptions;
  }

  serialize() {
    atomicWriteFile(this.filePath, JSON.stringify(this.subscriptions), { encoding: "utf8" });
  }

  all(now = Date.now()) {
    return this.subscriptions.map((item) => ({
      ...item,
      state: classify(item, now, item.stateDivisor ?? 2),
    }));
  }

  due(now = Date.now()) {
    return this.all(now).filter((item) => item.state === "due" && !item.isPaused);
  }

  add(subscription) {
    const normalized = normalizeSubscription(subscription);
    const item = { ...normalized, archive: path.join(this.directory, normalized.id) };
    this.subscriptions.push(item);
    this.serialize();
    return item;
  }

  remove(id) {
    this.subscriptions = this.subscriptions.filter((item) => item.id !== id);
    this.serialize();
  }

  update(next) {
    const normalized = normalizeSubscription(next);
    this.subscriptions = this.subscriptions.map((item) => (item.id === normalized.id ? normalized : item));
    this.serialize();
    return normalized;
  }

  async exportWithDialog(dialog) {
    const result = await dialog.showSaveDialog({
      title: "Export Subscriptions",
      defaultPath: "Vesper_Exported_Subscriptions.json",
    });
    if (result?.canceled || !result?.filePath) return { canceled: true };
    this.exportTo(result.filePath);
    return { canceled: false, filePath: result.filePath };
  }

  async importWithDialog(dialog) {
    const result = await dialog.showOpenDialog({
      title: "Import Subscriptions",
      properties: ["openFile"],
    });
    if (result?.canceled || !result?.filePaths?.length) return { canceled: true };
    try {
      return { canceled: false, subscriptions: this.importFile(result.filePaths[0]) };
    } catch {
      dialog.showErrorBox?.("Error Importing Subscriptions", "The file you selected is not a valid subscriptions file.  Please select a valid subscriptions file.");
      return { canceled: false, error: "Invalid subscriptions file" };
    }
  }

  exportTo(filePath) {
    fs.copyFileSync(this.filePath, filePath);
    return { ok: true, filePath };
  }

  importFile(filePath) {
    const parsed = validateImported(JSON.parse(fs.readFileSync(filePath, "utf8")));
    fs.copyFileSync(filePath, this.filePath);
    this.deserialize();
    return this.subscriptions;
  }
}

module.exports = { UNIT_FACTORS, periodMs, classify, normalizeSubscription, validateImported, SubscriptionStore };
