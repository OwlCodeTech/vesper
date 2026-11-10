"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const zlib = require("zlib");
const { VesperDatabase } = require("../src/main/database");
const { BackupService } = require("../src/main/backup-service");
const { validateBackupSchema } = require("../src/main/backup");

function makeLibrary(dir, marker) {
  const db = new VesperDatabase({ dir: path.join(dir, "storage") });
  const now = new Date().toISOString();
  db.db.prepare("INSERT INTO playlist(parentHash,hash,configuration,title,description,url,filename,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?,?,?)")
    .run("p", marker, "default-configuration", marker, "d", "https://example.com/" + marker, "F:/x.mp4", now, now);
  return db;
}

test("backup restore uses original dialog semantics and relaunch flag", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-backup-dialog-"));
  const db = makeLibrary(dataDir, "dlg-hash");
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
  assert.equal(restored.title, "dlg-hash");
  assert.ok(progress.some((state) => state.phase === "snapshot" || state.phase === "compress"));

  db.close();
  fs.writeFileSync(path.join(__dirname, "..", "..", "reports", "backup-dialog.json"), JSON.stringify({ ok: true, calls, phases: progress.map((p) => p.phase) }, null, 2));
});

test("restore invalid file returns original error message", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-backup-invalid-"));
  const db = makeLibrary(dir, "keep-hash");
  const badFile = path.join(dir, "bad.db.gz");
  fs.writeFileSync(badFile, "not a database");
  const service = new BackupService(db, { chooseOpen: async () => ({ canceled: false, filePaths: [badFile] }) });
  const result = await service.restore();
  assert.equal(result.ok, undefined);
  assert.match(result.error, /not a Vesper database backup/);
  assert.equal(db.db.prepare("SELECT title FROM playlist WHERE hash = ?").get("keep-hash").title, "keep-hash");
  db.close();
});

test("a SQLite file without Vesper tables is rejected before it replaces the library", async () => {
  const currentDir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-backup-current-"));
  const otherDir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-backup-other-"));
  const db = makeLibrary(currentDir, "current-hash");

  // 造一个合法 SQLite 但结构不对的库，模拟“选错文件”。
  const BetterSqlite3 = require("better-sqlite3");
  const wrong = new BetterSqlite3(path.join(otherDir, "wrong.db"));
  wrong.exec("CREATE TABLE unrelated(id INTEGER PRIMARY KEY, note TEXT)");
  wrong.close();
  const service = new BackupService(db, { chooseOpen: async () => ({ canceled: false, filePaths: [path.join(otherDir, "wrong.db")] }) });
  const result = await service.restore();
  assert.equal(result.ok, undefined);
  assert.match(result.error, /missing the Vesper table/);
  assert.equal(db.db.prepare("SELECT title FROM playlist WHERE hash = ?").get("current-hash").title, "current-hash");
  db.close();
});

test("settings restore UI distinguishes a validation error from success", () => {
  const renderer = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "app.js"), "utf8");
  assert.match(renderer, /恢复前会校验备份并保留当前库/);
  assert.match(renderer, /当前媒体库未更改/);
  assert.match(renderer, /result\.error/);
  assert.match(renderer, /set-backup-status/);
});

test("validateBackupSchema accepts a real Vesper backup and rejects plain data", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-backup-validate-"));
  const db = makeLibrary(dir, "valid-hash");
  const dbPath = db.getDatabaseFilePath();
  assert.equal(validateBackupSchema(dbPath).ok, true);
  db.close();
  const bad = path.join(dir, "bad.sqlite");
  fs.writeFileSync(bad, "not sqlite");
  assert.match(validateBackupSchema(bad).error, /cannot be read/);
});
