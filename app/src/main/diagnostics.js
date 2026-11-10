"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

function safe(fn, fallback) {
  try { return fn(); } catch { return fallback; }
}

function collectDiagnostics(options = {}) {
  const queue = options.queue;
  const states = {};
  for (const task of queue?.downloadQueue || []) states[task.state || "unknown"] = (states[task.state || "unknown"] || 0) + 1;
  const subscriptions = safe(() => options.subscriptions?.all?.() || [], []);
  const libraryPage = safe(() => options.library?.getLibraryByPage?.({ page: 1, pageSize: 1 }), { total: 0 });
  return {
    schema: "vesper-diagnostics/1",
    generatedAt: new Date().toISOString(),
    application: {
      name: "Vesper",
      version: safe(() => options.app?.getVersion?.() || options.version, "0.1.0"),
      electron: process.versions.electron || null,
      chrome: process.versions.chrome || null,
      node: process.versions.node || null,
    },
    system: {
      platform: process.platform,
      arch: process.arch,
      release: os.release(),
    },
    dataDirectory: options.dataDir || null,
    library: {
      items: Number(libraryPage?.total || 0),
      tags: safe(() => options.library.getAllTags().length, 0),
      categories: safe(() => options.library.getAllCategories().length, 0),
    },
    subscriptions: {
      total: subscriptions.length,
      paused: subscriptions.filter((item) => item.isPaused).length,
    },
    downloads: {
      total: safe(() => queue.getQueueLength(), 0),
      states,
    },
    configurations: safe(() => options.config?.list?.() || [], []),
  };
}

class DiagnosticsService {
  constructor(options = {}) {
    this.options = options;
  }

  collect() {
    return collectDiagnostics(this.options);
  }

  async exportWithDialog(dialog, targetPath) {
    const defaultPath = targetPath || path.join(os.homedir(), "Vesper-diagnostics-" + new Date().toISOString().slice(0, 10) + ".json");
    let filePath = targetPath;
    if (!filePath) {
      const result = await dialog.showSaveDialog({ title: "Export Vesper Diagnostics", defaultPath, filters: [{ name: "JSON", extensions: ["json"] }] });
      if (result?.canceled || !result?.filePath) return { canceled: true };
      filePath = result.filePath;
    }
    const report = this.collect();
    fs.writeFileSync(filePath, JSON.stringify(report, null, 2) + "\n");
    return { canceled: false, filePath, report };
  }
}

module.exports = { collectDiagnostics, DiagnosticsService };
