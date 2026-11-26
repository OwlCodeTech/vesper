"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const zlib = require("zlib");
const { ConfigStore } = require("../src/main/config/config-store");
const { VesperDatabase } = require("../src/main/library/database");
const { BUNDLE_KIND, validateBundle, exportBundle, applyBundle } = require("../src/main/config/bundle");
const { backupDatabase, stageRestore, detectBackupKind, SQLITE_HEADER } = require("../src/main/storage/backup");

test("configuration bundle validates and round-trips", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-bundle-"));
  const store = new ConfigStore(dir);
  const bundle = exportBundle({ configStore: store, configNames: ["default-configuration"], includeGlobals: true, globalStorage: { General: { "disable-tray-icon": "true" } } });
  assert.equal(bundle.kind, BUNDLE_KIND);
  assert.equal(validateBundle(bundle).ok, true);
  assert.equal(validateBundle({ kind: "wrong" }).error.includes("not a Vesper"), true);
  const target = new ConfigStore(fs.mkdtempSync(path.join(os.tmpdir(), "stacher-target-")));
  const globals = new Map();
  const result = applyBundle(bundle, { configStore: target, configs: [{ bundleName: "default-configuration", targetName: "imported" }], includeGlobals: true, globalStorage: globals });
  assert.deepEqual(result.imported.configs, ["imported"]);
  assert.equal(result.imported.globals, 1);
  assert.equal(globals.get("General.disable-tray-icon"), "true");
});

test("database backup is gzip and restore detects SQLite", { skip: !fs.existsSync(path.join(__dirname, "../node_modules/better-sqlite3/build/Release/better_sqlite3.node")) }, async () => {
  const { VesperDatabase } = require("../src/main/library/database");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-backup-"));
  const db = new VesperDatabase({ dir });
  try {
    const out = path.join(dir, "backup.db.gz");
    const result = await backupDatabase(db, out);
    assert.equal(result.ok, true);
    assert.equal(detectBackupKind(fs.readFileSync(out).subarray(0, 2)), "gzip");
    db.close();
    const restore = await stageRestore(db, out);
    assert.equal(restore.ok, true);
    assert.equal(fs.readFileSync(restore.staged).subarray(0, SQLITE_HEADER.length).equals(SQLITE_HEADER), true);
    fs.unlinkSync(restore.staged);
  } finally {
    if (db.db?.open) db.close();
  }
});
