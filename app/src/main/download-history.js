"use strict";

const fs = require("fs");
const path = require("path");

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
    state: stateOverride || state.state,
    sub_state: state.sub_state,
    status: { ...state.status },
    log: state.log.slice(-40),
    updatedAt: new Date().toISOString(),
  };
}

class DownloadHistoryStore {
  constructor(filePath, options = {}) {
    this.filePath = filePath;
    this.limit = Math.max(1, Number(options.limit) || 200);
    this.records = this.load();
  }

  load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, "utf8"));
      if (!Array.isArray(parsed)) return [];
      return parsed.filter((item) => item && item.id && item.url).slice(0, this.limit);
    } catch {
      return [];
    }
  }

  save() {
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
    const temp = this.filePath + ".tmp";
    fs.writeFileSync(temp, JSON.stringify(this.records, null, 2));
    fs.renameSync(temp, this.filePath);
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
      log: Array.isArray(record.log) ? [...record.log] : [],
      restored: true,
      history: true,
      url: record.url,
      configuration: record.configuration || "default-configuration",
    }));
  }
}

module.exports = { DownloadHistoryStore, recordFromTask, TERMINAL_STATES, ACTIVE_STATES };
