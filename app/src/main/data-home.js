"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

let Database = null;
try { Database = require("better-sqlite3"); } catch {}

function hasLibraryDatabase(dir) {
  return Boolean(dir) && (fs.existsSync(path.join(dir, "storage", "vesper.db")) || fs.existsSync(path.join(dir, "storage", "stacher.db")));
}

function libraryStats(filePath) {
  if (!Database || !fs.existsSync(filePath)) return { items: -1, tagLinks: -1 };
  let db;
  try {
    db = new Database(filePath, { readonly: true, fileMustExist: true });
    const count = (table, column = "*") => {
      try { return Number(db.prepare("SELECT COUNT(" + column + ") AS count FROM " + table).get().count) || 0; } catch { return 0; }
    };
    return { items: count("playlist"), tagLinks: count("tag_links"), categoryLinks: count("category_links") };
  } catch {
    return { items: -1, tagLinks: -1, categoryLinks: -1 };
  } finally {
    try { db?.close(); } catch {}
  }
}

function resolveDataHome(options = {}) {
  const env = options.env || process.env;
  const home = options.home || os.homedir();
  if (env.VESPER_DATA) return { dir: env.VESPER_DATA, source: "vesper-env" };
  if (env.STACHER_REVERSE_DATA) return { dir: env.STACHER_REVERSE_DATA, source: "legacy-env" };
  const vesperHome = path.join(home, ".vesper");
  const legacyHome = path.join(home, ".stacher");
  const vesperDb = path.join(vesperHome, "storage", "vesper.db");
  const legacyDb = path.join(legacyHome, "storage", "stacher.db");
  const hasVesperDb = fs.existsSync(vesperDb);
  const hasLegacyDb = fs.existsSync(legacyDb);
  if (hasVesperDb && hasLegacyDb) {
    // 改名后的早期版本可能创建过一个空 vesper.db；旧库仍含真实媒体/标签时不能切走。
    const vesperStats = libraryStats(vesperDb);
    const legacyStats = libraryStats(legacyDb);
    const vesperScore = vesperStats.items * 1000 + Math.max(0, vesperStats.tagLinks) + Math.max(0, vesperStats.categoryLinks);
    const legacyScore = legacyStats.items * 1000 + Math.max(0, legacyStats.tagLinks) + Math.max(0, legacyStats.categoryLinks);
    return legacyScore > vesperScore
      ? { dir: legacyHome, source: "legacy-richer-database" }
      : { dir: vesperHome, source: "vesper-database" };
  }
  if (hasVesperDb) return { dir: vesperHome, source: "vesper-database" };
  if (hasLegacyDb) return { dir: legacyHome, source: "legacy-database" };
  if (fs.existsSync(vesperHome)) return { dir: vesperHome, source: "vesper-directory" };
  if (fs.existsSync(legacyHome)) return { dir: legacyHome, source: "legacy-directory" };
  return { dir: vesperHome, source: "new-install" };
}

module.exports = { hasLibraryDatabase, libraryStats, resolveDataHome };
