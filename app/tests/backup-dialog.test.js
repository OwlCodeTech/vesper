"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { VesperDatabase } = require("../src/main/database");
const { BackupService } = require("../src/main/backup-service");

test("backup restore uses original dialog semantics and relaunch flag", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-backup-dialog-"));
  const db = new VesperDatabase({ dir: path.join(dataDir, "storage") });
  const now = new Date().toISOString();
  db.db.prepare("INSERT INTO playlist(parentHash,hash,configuration,title,description,url,filename,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?,?,?)")
    .run("p", "dlg-hash", "default-configuration", "Dialog Video", "d", "https://example.com/dlg", "F:/x.mp4", now, now);

  const calls = { save: 0, open: 0, message: 0 };
  const progress = [];
  const service = new BackupService(db, {
    emitProgress: (state) => progress.push(state),
    chooseSave: async (options) => {
      calls.save++;
      assert.equal(options.title, "Back Up Database");
      assert.equal(options.defaultPath, "Vesper_Library_Backup_" + new Date().toISOString().slice(0, 10) + ".db.gz");
      assert.equal(options.filters[0].extensions.join(","), "db.gz,gz");
      return { canceled: false, filePath: path.join(dataDir, "chosen.db.gz") };
    },
    chooseOpen: async (options) => {
      calls.open++;
      assert.equal(options.title, "Restore Database");
      assert.equal(options.properties.join(","), "openFile");
      assert.equal(options.filters[0].extensions.join(","), "gz,db");
      assert.equal(options.filters[1].name, "All Files");
      return { canceled: false, filePaths: [path.join(dataDir, "chosen.db.gz")] };
    },
  });

  const cancelSave = await new BackupService(db, { chooseSave: async () => ({ canceled: true }) }).backup();
  assert.deepEqual(cancelSave, { canceled: true });
  const cancelOpen = await new BackupService(db, { chooseOpen: async () => ({ canceled: true }) }).restore();
  assert.deepEqual(cancelOpen, { canceled: true });

  const backup = await service.backup();
  assert.equal(backup.ok, true);
  assert.equal(calls.save, 1);

  const restore = await service.restore();
  assert.equal(restore.ok, true);
  assert.equal(calls.open, 1);
  const restored = db.db.prepare("SELECT title FROM playlist WHERE hash = ?").get("dlg-hash");
  assert.equal(restored.title, "Dialog Video");
  assert.ok(progress.some((state) => state.phase === "snapshot" || state.phase === "compress"));

  db.close();
  fs.writeFileSync(path.join(__dirname, "..", "..", "reports", "backup-dialog.json"), JSON.stringify({ ok: true, calls, phases: progress.map((p) => p.phase) }, null, 2));
});

test("restore invalid file returns original error message", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-backup-invalid-"));
  const db = new VesperDatabase({ dir: path.join(dir, "storage") });
  const badFile = path.join(dir, "bad.db.gz");
  fs.writeFileSync(badFile, "not a database");
  const service = new BackupService(db, { chooseOpen: async () => ({ canceled: false, filePaths: [badFile] }) });
  const result = await service.restore();
  assert.equal(result.ok, undefined);
  assert.match(result.error, /not a Vesper database backup/);
  db.close();
});
