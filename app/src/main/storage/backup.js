"use strict";

const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { pipeline } = require("stream/promises");

const SQLITE_HEADER = Buffer.from("SQLite format 3\0", "utf8");
const GZIP_HEADER = Buffer.from([0x1f, 0x8b]);

function detectBackupKind(buffer) {
  if (buffer.length >= SQLITE_HEADER.length && buffer.subarray(0, SQLITE_HEADER.length).equals(SQLITE_HEADER)) return "sqlite";
  if (buffer.length >= 2 && buffer.subarray(0, 2).equals(GZIP_HEADER)) return "gzip";
  return "unknown";
}

function backupFileName(date = new Date()) {
  return "Vesper_Library_Backup_" + date.toISOString().slice(0, 10) + ".db.gz";
}

async function backupDatabase(database, targetPath, options = {}) {
  const emit = options.onProgress || (() => {});
  if (!database?.db?.open) return { error: "The database is not available." };
  const temp = path.join(database.dir, ".backup-tmp-" + Date.now() + ".db");
  try {
    emit({ phase: "snapshot", percent: 0, done: false });
    await database.backupTo(temp, (percent) => emit({ phase: "snapshot", percent: Math.round(Number(percent) * 100), done: false }));
    const total = fs.statSync(temp).size;
    let written = 0;
    const reader = fs.createReadStream(temp);
    reader.on("data", (chunk) => { written += chunk.length; emit({ phase: "compress", percent: total > 0 ? Math.round((written / total) * 100) : 100, done: false }); });
    await pipeline(reader, zlib.createGzip(), fs.createWriteStream(targetPath));
    emit({ phase: "compress", percent: 100, done: true });
    return { ok: true, filePath: targetPath };
  } catch (error) {
    try { if (fs.existsSync(targetPath)) fs.unlinkSync(targetPath); } catch {}
    return { error: error.message || "Failed to back up the database." };
  } finally {
    try { if (fs.existsSync(temp)) fs.unlinkSync(temp); } catch {}
  }
}

function validateBackupSchema(filePath) {
  let BetterSqlite3;
  try { BetterSqlite3 = require("better-sqlite3"); } catch { return { error: "SQLite support is unavailable." }; }
  let candidate;
  let validationCopy = null;
  try {
    // 当前库通常处于 EXCLUSIVE 锁定模式；校验副本而不是直接打开源文件，避免锁冲突。
    validationCopy = filePath + ".validate-" + process.pid + "-" + Date.now();
    fs.copyFileSync(filePath, validationCopy);
    // WAL 模式下最新表结构/数据可能仍在 -wal 文件；副本必须带上它才能正确校验。
    for (const suffix of ["-wal", "-shm"]) {
      try { if (fs.existsSync(filePath + suffix)) fs.copyFileSync(filePath + suffix, validationCopy + suffix); } catch {}
    }
    candidate = new BetterSqlite3(validationCopy, { readonly: true, fileMustExist: true });
    const tables = new Set(candidate.prepare("SELECT name FROM sqlite_master").all().map((row) => row.name));
    for (const required of ["playlist", "tags", "categories", "tag_links", "category_links", "library_settings", "meta"]) {
      if (!tables.has(required)) return { error: "The backup is missing the Vesper table: " + required };
    }
    const playlistColumns = new Set(candidate.prepare("PRAGMA table_info(playlist)").all().map((row) => row.name));
    for (const required of ["hash", "url", "title", "filename", "createdAt"]) {
      if (!playlistColumns.has(required)) return { error: "The backup is missing the playlist column: " + required };
    }
    const integrity = candidate.prepare("PRAGMA integrity_check").get();
    const integrityValue = integrity ? Object.values(integrity)[0] : "";
    if (String(integrityValue).toLowerCase() !== "ok") return { error: "The backup failed SQLite integrity check." };
    return { ok: true };
  } catch (error) {
    return { error: "The backup database cannot be read: " + (error.message || error) };
  } finally {
    try { candidate?.close(); } catch {}
    for (const suffix of ["", "-wal", "-shm"]) {
      try { if (validationCopy && fs.existsSync(validationCopy + suffix)) fs.unlinkSync(validationCopy + suffix); } catch {}
    }
  }
}

async function stageRestore(database, sourcePath, options = {}) {
  const emit = options.onProgress || (() => {});
  const databaseDir = database.dir;
  const staged = path.join(databaseDir, ".restore-tmp-" + Date.now() + ".db");
  const kind = detectBackupKind(fs.readFileSync(sourcePath).subarray(0, 32));
  try {
    if (kind === "gzip") {
      const total = fs.statSync(sourcePath).size;
      let read = 0;
      const reader = fs.createReadStream(sourcePath);
      reader.on("data", (chunk) => { read += chunk.length; emit({ phase: "decompress", percent: total > 0 ? Math.round((read / total) * 100) : 100, done: false }); });
      await pipeline(reader, zlib.createGunzip(), fs.createWriteStream(staged));
    } else if (kind === "sqlite") fs.copyFileSync(sourcePath, staged);
    else return { error: "This file is not a Vesper database backup (.db.gz) or a SQLite database." };
    emit({ phase: "validate", percent: 50, done: false });
    const header = fs.readFileSync(staged).subarray(0, SQLITE_HEADER.length);
    if (!header.equals(SQLITE_HEADER)) return { error: "The restored file is not a valid SQLite database." };
    const schema = validateBackupSchema(staged);
    if (!schema.ok) {
      try { fs.unlinkSync(staged); } catch {}
      return { error: schema.error };
    }
    emit({ phase: "validate", percent: 100, done: true });
    return { ok: true, staged };
  } catch (error) {
    try { if (fs.existsSync(staged)) fs.unlinkSync(staged); } catch {}
    return { error: error.message || "Failed to restore the database." };
  }
}

module.exports = { detectBackupKind, backupFileName, backupDatabase, stageRestore, validateBackupSchema, SQLITE_HEADER };
