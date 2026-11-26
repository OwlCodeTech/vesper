"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { collectDiagnostics, DiagnosticsService } = require("../src/main/diagnostics/diagnostics");

test("diagnostics contain counts and environment without media content", () => {
  const report = collectDiagnostics({
    app: { getVersion: () => "0.1.0" },
    dataDir: "C:/vesper-data",
    library: {
      getLibraryByPage: () => ({ total: 3 }),
      getAllTags: () => ["tag-a", "tag-b"],
      getAllCategories: () => ["cat-a"],
    },
    subscriptions: { all: () => [{ isPaused: true }, { isPaused: false }] },
    queue: {
      downloadQueue: [{ state: "complete" }, { state: "error" }, { state: "error" }],
      getQueueLength: () => 3,
    },
    config: { list: () => ["default-configuration", "music"] },
  });
  assert.equal(report.application.name, "Vesper");
  assert.equal(report.application.version, "0.1.0");
  assert.equal(report.library.items, 3);
  assert.equal(report.library.tags, 2);
  assert.deepEqual(report.downloads.states, { complete: 1, error: 2 });
  assert.equal(report.subscriptions.total, 2);
  assert.equal(report.subscriptions.paused, 1);
  assert.equal(report.url, undefined);
});

test("diagnostics export writes a JSON file and supports cancellation", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vesper-diagnostics-"));
  const service = new DiagnosticsService({
    app: { getVersion: () => "0.1.0" },
    dataDir: dir,
    library: { getLibraryByPage: () => ({ total: 0 }), getAllTags: () => [], getAllCategories: () => [] },
    subscriptions: { all: () => [] },
    queue: { downloadQueue: [], getQueueLength: () => 0 },
    config: { list: () => [] },
  });
  const target = path.join(dir, "diagnostics.json");
  const exported = await service.exportWithDialog({}, target);
  assert.equal(exported.canceled, false);
  assert.equal(JSON.parse(fs.readFileSync(target, "utf8")).schema, "vesper-diagnostics/1");
  const canceled = await service.exportWithDialog({ showSaveDialog: async () => ({ canceled: true }) });
  assert.deepEqual(canceled, { canceled: true });
  fs.rmSync(dir, { recursive: true, force: true });
});
