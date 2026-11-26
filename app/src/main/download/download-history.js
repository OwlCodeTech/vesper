"use strict";

const fs = require("fs");
const path = require("path");
const { atomicWriteFile, readJsonFile } = require("../storage/atomic-file");

const TERMINAL_STATES = new Set(["complete", "error", "canceled", "interrupted"]);
const ACTIVE_STATES = new Set(["ready", "downloading", "preprocessing", "paused"]);

function recordFromTask(task, stateOverride) {
  const state = task.getState();
  return {
    id: state.metadata.id,
    url: task.url,
    title: state.metadata.title || "",
    filename: state.metadata.filename || "",
    thumbnail: state.metadata.thumbnail || "",
    configuration: task.configuration || "default-configuration",
    ...(task.source === "agent" && { source: task.source }),
    state: stateOverride || state.state,
    sub_state: state.sub_state,
    status: { ...state.status },
    error_code: state.error_code || "",
    error_message: state.error_message || "",
    log: state.log.slice(-40),
    updatedAt: new Date().toISOString(),
  };
}

class DownloadHistoryStore {
  constructor(filePath, options = {}) {
    this.filePath = filePath;
    this.limit = Math.max(1, Number(options.limit) || 200);
    // debounceMs > 0 时合并短时间内的多次写盘；默认 0 保持立即写入。
    this.debounceMs = Math.max(0, Number(options.debounceMs) || 0);
    this.writer = options.writer || atomicWriteFile;
    this.saveTimer = null;
    this.records = this.load();
  }

  load() {
    const parsed = readJsonFile(this.filePath, []);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item) => item && item.id && item.url).slice(0, this.limit);
  }

  save() {
    if (!this.debounceMs) return this.flush();
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => this.flush(), this.debounceMs);
    if (this.saveTimer.unref) this.saveTimer.unref();
  }

  // 立即写盘；退出前必须调用，保证防抖期间的修改不丢。
  flush() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    this.writer(this.filePath, JSON.stringify(this.records, null, 2), { encoding: "utf8" });
  }

  list() {
    return this.records.map((item) => ({ ...item, status: { ...(item.status || {}) }, log: [...(item.log || [])] }));
  }

  find(id) {
    return this.records.find((item) => item.id === id) || null;
  }

  upsert(record) {
    if (!record || !record.id || !record.url) return null;
    const entry = {
      ...record,
      status: { ...(record.status || {}) },
      log: Array.isArray(record.log) ? record.log.slice(-40) : [],
      updatedAt: record.updatedAt || new Date().toISOString(),
    };
    this.records = [entry, ...this.records.filter((item) => item.id !== entry.id)].slice(0, this.limit);
    this.save();
    return entry;
  }

  remove(id) {
    const before = this.records.length;
    this.records = this.records.filter((item) => item.id !== id);
    if (this.records.length !== before) this.save();
    return before !== this.records.length;
  }

  clear(state = "all") {
    const before = this.records.length;
    this.records = state === "all" ? [] : this.records.filter((item) => item.state !== state);
    if (this.records.length !== before) this.save();
    return before - this.records.length;
  }

  markInterrupted(tasks) {
    for (const task of tasks || []) {
      if (!task || task.metadata?.is_cleared) continue;
      if (ACTIVE_STATES.has(task.state)) this.upsert(recordFromTask(task, "interrupted"));
    }
  }

  toStates() {
    return this.records.map((record) => ({
      metadata: {
        id: record.id,
        title: record.title || "Unknown",
        filename: record.filename || "",
        thumbnail: record.thumbnail || "",
        url: record.url,
        is_cleared: false,
      },
      state: ACTIVE_STATES.has(record.state) ? "interrupted" : record.state,
      sub_state: record.sub_state || "",
      status: { ...(record.status || {}) },
      error_code: record.error_code || "",
      error_message: record.error_message || "",
      log: Array.isArray(record.log) ? [...record.log] : [],
      restored: true,
      history: true,
      url: record.url,
      configuration: record.configuration || "default-configuration",
    }));
  }
}

module.exports = { DownloadHistoryStore, recordFromTask, TERMINAL_STATES, ACTIVE_STATES };
