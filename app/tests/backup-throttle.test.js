"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { VesperDatabase } = require("../src/main/library/database");
const { BackupService } = require("../src/main/storage/backup-service");

test("backup progress is throttled to 200ms like original", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-throttle-"));
  const db = new VesperDatabase({ dir: path.join(dataDir, "storage") });
  const now = new Date().toISOString();
  db.db.prepare("INSERT INTO playlist(parentHash,hash,configuration,title,description,url,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?,?)")
    .run("p", "th-hash", "default-configuration", "Throttle Video", "d", "https://example.com/th", now, now);
  const emitted = [];
  const service = new BackupService(db, {
    emitProgress: (state) => emitted.push({ ...state, at: Date.now() }),
    chooseSave: async () => ({ canceled: false, filePath: path.join(dataDir, "t.db.gz") }),
  });
  const result = await service.backup();
  assert.equal(result.ok, true);
  assert.ok(emitted.length > 0);
  assert.equal(emitted[emitted.length - 1].done, true);
  assert.ok(emitted.length <= 8, "small db should not spam progress events, got " + emitted.length);
  const phases = [...new Set(emitted.map((e) => e.phase))];
  assert.ok(phases.includes("snapshot") && phases.includes("compress"));
  db.close();
  fs.writeFileSync(require("./helpers/report-path").reportPath("backup-throttle.json"), JSON.stringify({ ok: true, emissions: emitted.length, phases }, null, 2));
});

test("throttle still emits done event immediately", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-throttle2-"));
  const db = new VesperDatabase({ dir: path.join(dataDir, "storage") });
  const emitted = [];
  const service = new BackupService(db, {
    emitProgress: (state) => emitted.push(state),
    chooseSave: async () => ({ canceled: false, filePath: path.join(dataDir, "x.db.gz") }),
  });
  await service.backup();
  assert.equal(emitted[emitted.length - 1].done, true);
  db.close();
});
