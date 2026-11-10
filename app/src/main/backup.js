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
    emit({ phase: "validate", percent: 100, done: true });
    return { ok: true, staged };
  } catch (error) {
    try { if (fs.existsSync(staged)) fs.unlinkSync(staged); } catch {}
    return { error: error.message || "Failed to restore the database." };
  }
}

module.exports = { detectBackupKind, backupFileName, backupDatabase, stageRestore, SQLITE_HEADER };
