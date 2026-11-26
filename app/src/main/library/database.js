"use strict";

const fs = require("fs");
const path = require("path");

let BetterSqlite3;
let electronNativeBinding = null;
try {
  BetterSqlite3 = require("better-sqlite3");
  if (process.versions.electron) {
    const path = require("path");
    const fs = require("fs");
    const candidate = path.join(__dirname, "..", "..", "..", "native", "electron", "better_sqlite3.node");
    if (fs.existsSync(candidate)) electronNativeBinding = candidate;
  }
} catch (error) {
  BetterSqlite3 = null;
  global.__vesperSqliteLoadError = error;
}

function normalizeLanguageList(value) {
  if (Array.isArray(value)) return [...new Set(value.flatMap((item) => normalizeLanguageList(item)))];
  if (value === null || value === undefined) return [];
  const text = String(value).trim();
  if (!text) return [];
  if (text.startsWith("[") && text.endsWith("]")) {
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed)) return [...new Set(parsed.flatMap((item) => normalizeLanguageList(item)))];
    } catch {}
  }
  if (text.startsWith('"') && text.endsWith('"')) {
    try {
      const parsed = JSON.parse(text);
      if (typeof parsed === "string") return normalizeLanguageList(parsed);
    } catch {}
  }
  return [...new Set(text.split(/[,，]/).map((item) => item.trim()).filter(Boolean))];
}

function splitSqlSchema(sql) {
  const ordinary = [];
  const fts = [];
  let current = "";
  let inTrigger = false;
  for (const line of sql.split(/\r?\n/)) {
    current += line + "\n";
    if (/CREATE\s+TRIGGER/i.test(line)) inTrigger = true;
    if (inTrigger && /^\s*END;\s*$/i.test(line)) {
      (current.includes("_fts") ? fts : ordinary).push(current);
      current = "";
      inTrigger = false;
      continue;
    }
    if (!inTrigger && /;\s*$/.test(line) && line.trim() && !line.trim().startsWith("--")) {
      (current.includes("_fts") ? fts : ordinary).push(current);
      current = "";
    }
  }
  if (current.trim()) (current.includes("_fts") ? fts : ordinary).push(current);
  return { ordinary, fts };
}

class VesperDatabase {
  constructor(options = {}) {
    this.dir = options.dir;
    // 品牌改名不能把旧媒体库“变空”：显式指定优先；否则沿用已有的
    // stacher.db，只有全新安装才创建 vesper.db。
    if (options.fileName) this.fileName = options.fileName;
    else if (fs.existsSync(path.join(this.dir, "vesper.db"))) this.fileName = "vesper.db";
    else if (fs.existsSync(path.join(this.dir, "stacher.db"))) this.fileName = "stacher.db";
    else this.fileName = "vesper.db";
    this.closedForRestore = false;
    this.ftsAvailable = false;
    if (!this.dir) throw new Error("database dir is required");
    fs.mkdirSync(this.dir, { recursive: true });
    this.filePath = path.join(this.dir, this.fileName);
    this.open();
  }

  open() {
    if (!BetterSqlite3) {
      throw new Error("better-sqlite3 is unavailable: " + (global.__vesperSqliteLoadError?.message || "unknown"));
    }
    this.db = electronNativeBinding ? new BetterSqlite3(this.filePath, { nativeBinding: electronNativeBinding }) : new BetterSqlite3(this.filePath);
    for (const pragma of [
      "journal_mode = WAL",
      "foreign_keys = ON",
      "synchronous = NORMAL",
      "cache_size = 10000",
      "temp_store = MEMORY",
      "encoding = 'UTF-8'",
      "auto_vacuum = FULL",
      "page_size = 4096",
      "locking_mode = EXCLUSIVE",
      "ignore_check_constraints = ON",
      "secure_delete = ON",
      "fullfsync = ON",
      "journal_size_limit = 1000000",
      "busy_timeout = 5000",
    ]) this.db.pragma(pragma);
    this.initialize();
  }

  initialize() {
    const schema = fs.readFileSync(path.join(__dirname, "schema.sql"), "utf8");
    const groups = splitSqlSchema(schema);
    this.db.exec(groups.ordinary.join("\n"));
    this.migrate();
    try {
      this.db.exec(groups.fts.join("\n"));
      this.ftsAvailable = true;
    } catch (error) {
      if (!/no such module: fts5/i.test(error.message)) throw error;
      this.ftsAvailable = false;
      this.ftsError = error.message;
    }
    this.seedLibrarySettings();
  }

  migrate() {
    // 第 14 节：为已有媒体库幂等补充“处理结果来源”字段，不丢失旧数据。
    const existing = new Set(this.db.prepare("PRAGMA table_info(playlist)").all().map((column) => column.name));
    const columns = {
      source_hash: "TEXT",
      derived_type: "TEXT",
      derived_params: "TEXT",
      generated_at: "TEXT",
    };
    for (const [name, type] of Object.entries(columns)) {
      if (!existing.has(name)) this.db.exec("ALTER TABLE playlist ADD COLUMN " + name + " " + type);
    }
    // 旧库不一定执行过新版 schema 中的索引语句；在这里幂等补齐。
    for (const statement of [
      "CREATE INDEX IF NOT EXISTS idx_playlist_created ON playlist(createdAt DESC)",
      "CREATE INDEX IF NOT EXISTS idx_playlist_parent ON playlist(parentHash, playlist_index)",
      "CREATE INDEX IF NOT EXISTS idx_playlist_configuration ON playlist(configuration)",
      "CREATE INDEX IF NOT EXISTS idx_playlist_favorite ON playlist(is_favorite)",
      "CREATE INDEX IF NOT EXISTS idx_tag_links_library ON tag_links(libraryId)",
      "CREATE INDEX IF NOT EXISTS idx_tag_links_tag ON tag_links(tagId)",
      "CREATE INDEX IF NOT EXISTS idx_category_links_library ON category_links(libraryId)",
      "CREATE INDEX IF NOT EXISTS idx_category_links_category ON category_links(categoryId)",
      "CREATE INDEX IF NOT EXISTS idx_points_playlist ON points_of_interest(playlist_id, visibility)",
      "CREATE INDEX IF NOT EXISTS idx_subtitles_playlist ON subtitles(playlist_id)",
    ]) {
      try { this.db.exec(statement); } catch {}
    }
  }

  seedLibrarySettings() {
    const defaults = require("./library-settings-defaults.json");
    const statement = this.db.prepare(
      "INSERT INTO library_settings (setting_key, value, type, title, description, default_value, setting_order, is_beta, is_hidden, extra) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) " +
      "ON CONFLICT(setting_key) DO UPDATE SET setting_order=excluded.setting_order, title=excluded.title, " +
      "description=excluded.description, default_value=excluded.default_value, is_beta=excluded.is_beta, " +
      "is_hidden=excluded.is_hidden, extra=excluded.extra"
    );
    const transaction = this.db.transaction((items) => {
      for (const item of items) {
        statement.run(item.setting_key, item.value, item.type, item.title, item.description, item.defaultValue, item.setting_order, item.is_beta, item.is_hidden, item.extra);
      }
    });
    transaction(defaults);
  }

  pragma(name) {
    return this.db.pragma(name);
  }

  getLibrary(options = {}) {
    const { page = 1, pageSize = 50, search = "", configuration = null, favorite = null, sort = "createdAt", direction = "DESC" } = options;
    const filters = [];
    const params = [];
    if (configuration) {
      filters.push("configuration = ?");
      params.push(configuration);
    }
    if (favorite !== null) {
      filters.push("is_favorite = ?");
      params.push(favorite ? 1 : 0);
    }
    if (search) {
      filters.push("(title LIKE ? OR description LIKE ? OR uploader LIKE ?)");
      params.push("%" + search + "%", "%" + search + "%", "%" + search + "%");
    }
    const where = filters.length ? " WHERE " + filters.join(" AND ") : "";
    const allowedSort = new Set(["createdAt", "updatedAt", "title", "duration", "file_size", "playlist_index"]);
    const sortColumn = allowedSort.has(sort) ? sort : "createdAt";
    const sortDirection = String(direction).toUpperCase() === "ASC" ? "ASC" : "DESC";
    const offset = Math.max(0, (Number(page) - 1) * Number(pageSize));
    const total = this.db.prepare("SELECT COUNT(*) AS count FROM playlist" + where).get(...params).count;
    const rows = this.db.prepare("SELECT * FROM playlist" + where + " ORDER BY " + sortColumn + " " + sortDirection + " LIMIT ? OFFSET ?").all(...params, Number(pageSize), offset);
    return { items: rows, total, page: Number(page), pageSize: Number(pageSize) };
  }

  getLibraryItem(id) {
    return this.db.prepare("SELECT * FROM playlist WHERE id = ?").get(id) ?? null;
  }

  getConfigurations() {
    return this.db.prepare("SELECT configuration, COUNT(*) AS count FROM playlist GROUP BY configuration ORDER BY configuration").all();
  }

  updateLibraryItem(id, patch) {
    const allowed = new Set(["title", "description", "thumbnail", "filename", "configuration", "is_favorite", "notes", "required_pin", "file_missing", "file_fingerprint", "file_metadata", "status"]);
    const entries = Object.entries(patch || {}).filter(([key]) => allowed.has(key));
    if (!entries.length) return this.getLibraryItem(id);
    const assignments = entries.map(([key]) => key + " = ?").join(", ");
    this.db.prepare("UPDATE playlist SET " + assignments + ", updatedAt = ? WHERE id = ?").run(...entries.map(([, value]) => value), new Date().toISOString(), id);
    return this.getLibraryItem(id);
  }

  removeItemByHash(hash) {
    return this.db.prepare("DELETE FROM playlist WHERE hash = ?").run(hash).changes;
  }

  getMeta(key, fallback = null) {
    const row = this.db.prepare("SELECT value FROM meta WHERE key = ?").get(key);
    return row ? row.value : fallback;
  }

  setMeta(key, value) {
    this.db.prepare("INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(key, String(value));
  }

  async backupTo(targetPath, onProgress) {
    if (!this.db?.open) throw new Error("The database is not available.");
    await this.db.backup(targetPath);
    if (onProgress) onProgress(1);
    return targetPath;
  }

  getDatabaseDir() {
    return this.dir;
  }

  getDatabaseFileName() {
    return this.fileName;
  }

  getDatabaseFilePath() {
    return this.filePath;
  }

  hydrateLibrarySetting(row) {
    if (!row) return null;
    const result = { ...row };
    // subtitleIndexLanguages 历史上以 string 类型保存，值可能是多层 JSON 字符串。
    if (result.setting_key === "subtitleIndexLanguages") {
      result.value = normalizeLanguageList(result.value);
      if (result.default_value !== undefined) result.defaultValue = normalizeLanguageList(result.default_value);
    }
    switch (result.type) {
      case "boolean":
        result.value = result.value === "true" || result.value === "1";
        result.defaultValue = result.default_value === "true" || result.default_value === "1";
        break;
      case "number":
        result.value = Number(result.value);
        result.defaultValue = Number(result.default_value);
        break;
      case "options":
      case "configurationSelect":
        try { result.value = result.value ? JSON.parse(result.value) : []; } catch { result.value = []; }
        try { result.defaultValue = result.default_value ? JSON.parse(result.default_value) : []; } catch { result.defaultValue = []; }
        break;
      default:
        break;
    }
    return result;
  }

  getLibrarySetting(key) {
    return this.hydrateLibrarySetting(this.db.prepare("SELECT * FROM library_settings WHERE setting_key = ?").get(key));
  }

  getAllLibrarySettings() {
    return this.db.prepare("SELECT * FROM library_settings ORDER BY setting_order ASC").all().map((row) => this.hydrateLibrarySetting(row));
  }

  saveLibrarySetting(key, value) {
    let serialized = value;
    if (Array.isArray(value)) serialized = JSON.stringify(value);
    else if (typeof value === "boolean") serialized = value ? "1" : "0";
    else serialized = String(value);
    return this.db.prepare("UPDATE library_settings SET value = ? WHERE setting_key = ?").run(serialized, key);
  }

  close() {
    if (this.db && this.db.open) this.db.close();
  }
}

module.exports = { VesperDatabase, splitSqlSchema, hasSqlite: Boolean(BetterSqlite3) };
