"use strict";

const fs = require("fs");
const crypto = require("crypto");
const path = require("path");
const { parseLibraryQuery, buildSafeFtsQuery, tokenizeSearchText, CJK_PATTERN } = require("./library-query");
const MEDIA_KINDS = require("../../renderer/media-kind");

// 按扩展名生成类型筛选条件。媒体库没有单独的类型列，这里与界面使用同一份扩展名表。
function mediaKindClause(kind, params) {
  const lists = { video: MEDIA_KINDS.VIDEO, audio: MEDIA_KINDS.AUDIO, image: MEDIA_KINDS.IMAGE };
  const known = [...MEDIA_KINDS.VIDEO, ...MEDIA_KINDS.AUDIO, ...MEDIA_KINDS.IMAGE];
  const like = (ext) => { params.push("%." + ext); return "lower(playlist.filename) LIKE ?"; };
  if (lists[kind]) return "(" + lists[kind].map(like).join(" OR ") + ")";
  if (kind === "other") return "(playlist.filename IS NULL OR NOT (" + known.map(like).join(" OR ") + "))";
  return null;
}

class LibraryRepository {
  constructor(database) {
    this.database = database;
    this.db = database.db;
  }

  hydrate(row) {
    if (!row) return null;
    const parse = (value, fallback) => {
      if (Array.isArray(value)) return value;
      if (typeof value !== "string" || !value) return fallback;
      try { const parsed = JSON.parse(value); return Array.isArray(parsed) ? parsed : fallback; } catch { return fallback; }
    };
    return {
      ...row,
      tags: parse(row.tags, []),
      categories: parse(row.categories, []),
      cast: parse(row.cast, []),
      heatmap: parse(row.heatmap, []),
      file_metadata: (() => { try { return JSON.parse(row.file_metadata || "{}"); } catch { return {}; } })(),
      derived_params: (() => { try { return row.derived_params ? JSON.parse(row.derived_params) : null; } catch { return null; } })(),
    };
  }


  enrichTaxonomy(items) {
    if (!Array.isArray(items) || !items.length) return items;
    const byHash = new Map(items.map((item) => [item.hash, item]));
    const hashes = [...byHash.keys()];
    const chunkSize = 800;
    for (let offset = 0; offset < hashes.length; offset += chunkSize) {
      const chunk = hashes.slice(offset, offset + chunkSize);
      const marks = chunk.map(() => "?").join(",");
      const tagRows = this.db.prepare("SELECT tl.libraryId, t.tag FROM tag_links tl JOIN tags t ON t.id=tl.tagId WHERE tl.libraryId IN (" + marks + ")").all(...chunk);
      const categoryRows = this.db.prepare("SELECT cl.libraryId, c.category FROM category_links cl JOIN categories c ON c.id=cl.categoryId WHERE cl.libraryId IN (" + marks + ")").all(...chunk);
      for (const row of tagRows) {
        const item = byHash.get(row.libraryId);
        if (item) item.tags = [...new Set([...(Array.isArray(item.tags) ? item.tags : []), row.tag])];
      }
      for (const row of categoryRows) {
        const item = byHash.get(row.libraryId);
        if (item) item.categories = [...new Set([...(Array.isArray(item.categories) ? item.categories : []), row.category])];
      }
    }
    return items;
  }

  getAllLibraryItems(options = {}) {
    // 分组视图需要完整数据集；单页接口有 500 条上限，不能直接用它做全量统计。
    const pageSize = Math.min(500, Math.max(1, Number(options.pageSize) || 500));
    const items = [];
    let page = 1;
    while (page <= 100000) {
      const result = this.getLibraryByPage({ ...options, page, pageSize });
      items.push(...result.items);
      if (!result.hasMore || !result.items.length) break;
      page += 1;
    }
    return items;
  }

  getLibraryGroupedByPage(configuration, groupBy, page = 1, pageSize = 50, search = "", tags = [], categories = [], sort = "createdAt", direction = "DESC", filters = null) {
    const sourceItems = this.getAllLibraryItems({ configuration, search, tags, categories, sort, direction, filters });
    const source = { items: sourceItems };
    const day = (value) => {
      const date = new Date(value);
      return date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0") + "-" + String(date.getDate()).padStart(2, "0");
    };
    const bucket = (item) => {
      if (groupBy === "uploader") return item.uploader || item.channel || "__unknown__";
      if (groupBy === "tag") {
        const values = Array.isArray(item.tags) ? item.tags : [];
        return values.length ? values[0] : null;
      }
      if (groupBy === "playlist") return item.parentHash || null;
      const created = new Date(item.createdAt);
      const now = new Date();
      const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const yesterday = new Date(today); yesterday.setDate(today.getDate() - 1);
      const weekStart = new Date(today); weekStart.setDate(today.getDate() - 6);
      const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
      if (created >= today) return "today";
      if (created >= yesterday) return "yesterday";
      if (created >= weekStart) return "this_week";
      if (created >= monthStart) return "this_month";
      return created.getFullYear() + "-" + String(created.getMonth() + 1).padStart(2, "0");
    };
    const map = new Map();
    for (const item of source.items) {
      const key = bucket(item);
      if (key === null) continue;
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(item);
    }
    const labels = { today: "Today", yesterday: "Yesterday", this_week: "This Week", this_month: "This Month", __unknown__: "Unknown" };
    const groups = [...map.entries()].map(([key, items]) => {
      const durations = items.map((item) => Number(item.duration) || 0);
      const dates = items.map((item) => item.createdAt || "").sort();
      return {
        groupBy,
        key,
        label: labels[key] || key,
        count: items.length,
        items,
        complete: true,
        total_duration: durations.reduce((sum, value) => sum + value, 0),
        last_added: dates.length ? dates[dates.length - 1] : "",
        bucketStart: groupBy === "createdAt" ? day(items[0]?.createdAt) : undefined,
        bucketEnd: groupBy === "createdAt" ? day(items[0]?.createdAt) : undefined,
      };
    });
    groups.sort((a, b) => b.count - a.count || String(a.key).localeCompare(String(b.key)));
    const safePage = Math.max(1, Number(page) || 1);
    const safeSize = Math.max(1, Number(pageSize) || 50);
    const offset = (safePage - 1) * safeSize;
    const paged = groups.slice(offset, offset + safeSize);
    const recentItems = groupBy === "createdAt" ? [] : source.items.slice(0, Math.min(50, source.items.length));
    return {
      groups: paged,
      recentItems,
      total_items: source.items.length,
      total_groups: groups.length,
      paged_group_count: paged.length,
      total_pages: Math.max(1, Math.ceil(groups.length / safeSize)),
      current_page: safePage,
      groupBy,
    };
  }

  getItemsForGroup(configuration, groupBy, groupKey, page = 1, pageSize = 100000, search = "", tags = [], categories = [], sort = "createdAt", direction = "DESC") {
    const all = { items: this.getAllLibraryItems({ configuration, search, tags, categories, sort, direction }) };
    const predicate = {
      uploader: (item) => (item.uploader || item.channel || "__unknown__") === groupKey,
      tag: (item) => Array.isArray(item.tags) && item.tags.includes(groupKey),
      playlist: (item) => item.parentHash === groupKey,
      createdAt: (item) => {
        const created = new Date(item.createdAt);
        const now = new Date();
        const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
        if (groupKey === "today") return created >= today;
        if (groupKey === "yesterday") { const d = new Date(today); d.setDate(d.getDate() - 1); return created >= d && created < today; }
        if (groupKey === "this_week") { const d = new Date(today); d.setDate(d.getDate() - 6); return created >= d; }
        if (groupKey === "this_month") return created >= new Date(now.getFullYear(), now.getMonth(), 1);
        return created.getFullYear() + "-" + String(created.getMonth() + 1).padStart(2, "0") === groupKey;
      },
    }[groupBy];
    if (!predicate) throw new Error("Unsupported groupBy: " + groupBy);
    const filtered = all.items.filter(predicate);
    const safePage = Math.max(1, Number(page) || 1);
    const safeSize = Math.max(1, Number(pageSize) || 100000);
    const offset = (safePage - 1) * safeSize;
    return filtered.slice(offset, offset + safeSize);
  }

  getSpriteSheet(hash) {
    const rows = this.db.prepare("SELECT cols, rows, interval, sheet_index, sheet_blob FROM sprites WHERE hash = ? ORDER BY sheet_index ASC").all(hash);
    if (!rows.length) return null;
    return { columns: rows[0].cols, rows: rows[0].rows, interval: rows[0].interval, spritesheet: "data:image/jpeg;base64," + rows[0].sheet_blob.toString("base64"), sheets: rows.map((row) => ({ index: row.sheet_index, data: "data:image/jpeg;base64," + row.sheet_blob.toString("base64") })) };
  }

  getAllURLDetectionPatterns() {
    return this.db.prepare("SELECT * FROM url_detection_patterns ORDER BY order_index ASC, id ASC").all();
  }

  saveURLDetectionPattern(item) {
    const now = new Date().toISOString();
    if (item.id) {
      this.db.prepare("UPDATE url_detection_patterns SET label=?, pattern=?, is_regex=?, configuration_name=?, enabled=?, order_index=?, updated_at=? WHERE id=?").run(item.label ?? null, item.pattern, item.is_regex ? 1 : 0, item.configuration_name, item.enabled === false ? 0 : 1, Number(item.order_index || 0), now, item.id);
      return item.id;
    }
    return Number(this.db.prepare("INSERT INTO url_detection_patterns (label,pattern,is_regex,configuration_name,enabled,order_index,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)").run(item.label ?? null, item.pattern, item.is_regex ? 1 : 0, item.configuration_name, item.enabled === false ? 0 : 1, Number(item.order_index || 0), now, now).lastInsertRowid);
  }

  deleteURLDetectionPattern(id) {
    return this.db.prepare("DELETE FROM url_detection_patterns WHERE id = ?").run(id).changes;
  }

  reorderURLDetectionPatterns(ids) {
    const tx = this.db.transaction(() => ids.forEach((id, index) => this.db.prepare("UPDATE url_detection_patterns SET order_index=?, updated_at=? WHERE id=?").run(index, new Date().toISOString(), id)));
    tx();
    return this.getAllURLDetectionPatterns();
  }

  getInfoJson(filePath) {
    const target = filePath.replace(/\.[^.]+$/, "") + ".info.json";
    if (!fs.existsSync(target)) return null;
    return JSON.parse(fs.readFileSync(target, "utf8"));
  }


  existsLibraryUrl(url) {
    return !!this.db.prepare("SELECT 1 FROM playlist WHERE url = ?").get(url);
  }

  getLibraryItemByUrl(url) {
    const item = this.hydrate(this.db.prepare("SELECT * FROM playlist WHERE url = ?").get(url));
    if (!item) return null;
    return this.enrichTaxonomy([item])[0];
  }

  getItemsWithRemoteThumbnails() {
    return this.db.prepare("SELECT hash, title, thumbnail FROM playlist WHERE thumbnail LIKE 'http%' ORDER BY createdAt DESC").all();
  }

  upsertLibraryItem(item) {
    if (!item || !item.hash || !item.url) throw new Error("Library item hash and url are required.");
    const now = new Date().toISOString();
    const j = (value, fallback) => {
      if (Array.isArray(value)) return JSON.stringify(value);
      if (typeof value === "string") return value;
      if (value && typeof value === "object") return JSON.stringify(value);
      return fallback;
    };
    const n = (value, fallback = null) => (value === undefined || value === null || value === "" ? fallback : value);
    const values = {
      parentHash: item.parentHash || item.parent_hash || item.hash,
      hash: item.hash,
      configuration: item.configuration || "default-configuration",
      title: n(item.title, "Unknown"),
      description: n(item.description, "NA"),
      thumbnail: n(item.thumbnail, ""),
      base64thumb: n(item.base64thumb, ""),
      url: item.url,
      filename: n(item.filename, null),
      playlist_index: Number(item.playlist_index ?? item.index ?? 0) || 0,
      createdAt: item.createdAt || now,
      updatedAt: now,
      uploader: n(item.uploader, ""),
      uploader_id: n(item.uploader_id, "NA"),
      uploader_url: n(item.uploader_url, "NA"),
      license: n(item.license, "NA"),
      creators: n(item.creators, "NA"),
      creator: n(item.creator, "NA"),
      timestamp: n(item.timestamp, "NA"),
      upload_date: n(item.upload_date, "NA"),
      release_date: n(item.release_date, "NA"),
      release_timestamp: n(item.release_timestamp, "NA"),
      release_year: n(item.release_year, "NA"),
      modified_timestamp: n(item.modified_timestamp, "NA"),
      modified_date: n(item.modified_date, "NA"),
      channel: n(item.channel, "NA"),
      channel_id: n(item.channel_id, "NA"),
      channel_url: n(item.channel_url, "NA"),
      channel_follower_count: n(item.channel_follower_count, "NA"),
      channel_is_verified: n(item.channel_is_verified, "NA"),
      location: n(item.location, "NA"),
      duration: Number(item.duration || 0),
      view_count: n(item.view_count, "0"),
      like_count: n(item.like_count, "0"),
      dislike_count: n(item.dislike_count, "0"),
      repost_count: n(item.repost_count, "0"),
      average_rating: n(item.average_rating, "0"),
      comment_count: n(item.comment_count, "0"),
      age_limit: n(item.age_limit, "0"),
      categories: j(item.categories, "[]"),
      tags: j(item.tags, "[]"),
      cast: j(item.cast, "[]"),
      is_favorite: item.is_favorite ? 1 : 0,
      file_metadata: j(item.file_metadata, "{}"),
      file_size: Number(item.file_size || 0),
      bitrate: Number(item.bitrate || 0),
      notes: n(item.notes, ""),
      heatmap: j(item.heatmap, "[]"),
      required_pin: n(item.required_pin, ""),
      source_hash: n(item.source_hash || item.sourceHash, null),
      derived_type: n(item.derived_type || item.derivedType, null),
      derived_params: j(item.derived_params || item.derivedParams, null),
      generated_at: n(item.generated_at || item.generatedAt, null),
    };
    const columns = Object.keys(values);
    const statement = "INSERT INTO playlist (" + columns.join(", ") + ") VALUES (" + columns.map((c) => "@" + c).join(", ") + ") ON CONFLICT(url) DO UPDATE SET " + columns.filter((c) => !["url", "hash"].includes(c)).map((c) => c + " = @" + c).join(", ") + ", file_missing = 0, file_fingerprint = ''";
    const tx = this.db.transaction(() => {
      this.db.prepare(statement).run(values);
      const row = this.db.prepare("SELECT hash FROM playlist WHERE url = ?").get(item.url);
      const libraryId = row ? row.hash : item.hash;
      this.db.prepare("DELETE FROM tag_links WHERE libraryId = ?").run(libraryId);
      this.db.prepare("DELETE FROM category_links WHERE libraryId = ?").run(libraryId);
      const tags = Array.isArray(item.tags) ? item.tags : [];
      const categories = Array.isArray(item.categories) ? item.categories : [];
      for (const tag of tags) this.ensureLink("tag_links", "tags", "tag", tag, libraryId);
      for (const category of categories) this.ensureLink("category_links", "categories", "category", category, libraryId);
    });
    tx();
    return this.getLibraryItemByUrl(item.url);
  }

  importFileToLibrary(item) {
    return this.upsertLibraryItem(item);
  }

  saveSpriteSheet(hash, buffer, interval, columns, rows) {
    this.db.prepare("INSERT INTO sprites (hash,sheet_index,sheet_blob,cols,rows,interval) VALUES (?,?,?,?,?,?) ON CONFLICT(hash,sheet_index) DO UPDATE SET sheet_blob=excluded.sheet_blob,cols=excluded.cols,rows=excluded.rows,interval=excluded.interval").run(hash, 0, buffer, columns, rows, interval);
    return this.getSpriteSheet(hash);
  }

  getLibraryItem(hash) {
    const item = this.hydrate(this.db.prepare("SELECT * FROM playlist WHERE hash = ?").get(hash));
    if (!item) return null;
    return this.enrichTaxonomy([item])[0];
  }

  getPlaybackQueue(hash) {
    const current = this.getLibraryItem(hash);
    if (!current) return [];
    const parent = current.parentHash || current.hash;
    const rows = this.db.prepare(
      "SELECT hash, title, duration, filename, playlist_index, parentHash FROM playlist " +
      "WHERE parentHash = ? AND filename IS NOT NULL AND filename != '' " +
      "ORDER BY CASE WHEN playlist_index > 0 THEN playlist_index ELSE 2147483647 END ASC, createdAt ASC"
    ).all(parent).map((row) => ({ ...row }));
    if (!rows.some((row) => row.hash === current.hash) && current.filename) {
      rows.push({ hash: current.hash, title: current.title, duration: current.duration, filename: current.filename, playlist_index: current.playlist_index, parentHash: current.parentHash });
    }
    return rows;
  }

  getLibraryByHash(hash) {
    return this.getLibraryItem(hash);
  }

  // 按磁盘路径查找条目；Windows 路径不区分大小写。
  findByFilename(filePath) {
    if (!filePath) return null;
    const target = path.resolve(String(filePath));
    const exact = this.db.prepare("SELECT hash, filename FROM playlist WHERE filename = ? LIMIT 1").get(target)
      || this.db.prepare("SELECT hash, filename FROM playlist WHERE filename = ? LIMIT 1").get(String(filePath));
    if (exact) return exact;
    if (process.platform !== "win32") return null;
    return this.db.prepare("SELECT hash, filename FROM playlist WHERE lower(filename) = lower(?) LIMIT 1").get(target) || null;
  }

  getLibraryByPage(options = {}) {
    const {
      configuration = null,
      page = 1,
      pageSize = 50,
      tags = [],
      categories = [],
      search = "",
      sort = "createdAt",
      direction = "DESC",
      filters = null,
    } = options;
    const parsed = parseLibraryQuery(search, tags, categories);
    const where = [];
    const params = [];
    if (Array.isArray(configuration)) {
      const names = configuration.filter(Boolean);
      if (names.length) {
        where.push("playlist.configuration IN (" + names.map(() => "?").join(",") + ")");
        params.push(...names);
      }
    } else if (configuration) {
      where.push("playlist.configuration = ?");
      params.push(configuration);
    }
    for (const clause of parsed.filters) where.push(clause);
    params.push(...parsed.params);
    if (parsed.tags.length) {
      for (const tag of parsed.tags) {
        where.push("EXISTS (SELECT 1 FROM tag_links tl JOIN tags t ON t.id=tl.tagId WHERE tl.libraryId=playlist.hash AND t.tag = ? COLLATE NOCASE)");
        params.push(tag);
      }
    }
    if (parsed.categories.length) {
      for (const category of parsed.categories) {
        where.push("EXISTS (SELECT 1 FROM category_links cl JOIN categories c ON c.id=cl.categoryId WHERE cl.libraryId=playlist.hash AND c.category = ? COLLATE NOCASE)");
        params.push(category);
      }
    }
    if (filters?.favorite) where.push("playlist.is_favorite = 1");
    if (filters?.missing) where.push("playlist.file_missing = 1");
    if (filters?.kind && filters.kind !== "all") {
      const clause = mediaKindClause(filters.kind, params);
      if (clause) where.push(clause);
    }
    if (filters?.source === "derived") where.push("playlist.source_hash IS NOT NULL");
    else if (filters?.source === "local") where.push("playlist.source_hash IS NULL AND playlist.url LIKE 'file://%'");
    else if (filters?.source === "download") where.push("playlist.source_hash IS NULL AND (playlist.url LIKE 'http%' OR playlist.url LIKE 'https%')");
    if (parsed.has || filters?.has) {
      const value = String(parsed.has || filters.has).toLowerCase();
      if (value === "subtitles") where.push("EXISTS (SELECT 1 FROM subtitles s WHERE s.playlist_id=playlist.id)");
      if (value === "bookmarks") where.push("EXISTS (SELECT 1 FROM points_of_interest p WHERE p.playlist_id=playlist.id AND p.visibility=1)");
      if (value === "notes") where.push("playlist.notes IS NOT NULL AND playlist.notes != ''");
      if (value === "favorites") where.push("playlist.is_favorite = 1");
      if (value === "missing") where.push("playlist.file_missing = 1");
      if (value === "pin") where.push("playlist.required_pin IS NOT NULL AND playlist.required_pin != ''");
    }
    for (const phrase of parsed.subtitles) {
      const safeFts = buildSafeFtsQuery(phrase);
      if (this.database.ftsAvailable && safeFts && !CJK_PATTERN.test(phrase)) {
        where.push("EXISTS (SELECT 1 FROM subtitles s JOIN subtitles_fts sf ON sf.rowid=s.id WHERE s.playlist_id=playlist.id AND subtitles_fts MATCH ?)");
        params.push(safeFts);
      } else {
        where.push("EXISTS (SELECT 1 FROM subtitles s WHERE s.playlist_id=playlist.id AND s.plain_text LIKE ? COLLATE NOCASE)");
        params.push("%" + phrase + "%");
      }
    }
    if (parsed.tokens.length) {
      const text = parsed.tokens.map(() => "(playlist.title LIKE ? OR playlist.description LIKE ? OR playlist.uploader LIKE ? OR playlist.notes LIKE ?)").join(" AND ");
      where.push("(" + text + ")");
      for (const token of parsed.tokens) {
        const like = "%" + token + "%";
        params.push(like, like, like, like);
      }
    }
    const whereSql = where.length ? " WHERE " + where.join(" AND ") : "";
    const allowedSort = new Set(["createdAt", "updatedAt", "title", "duration", "file_size", "bitrate"]);
    const sortColumn = allowedSort.has(sort) ? sort : "createdAt";
    const order = String(direction).toUpperCase() === "ASC" ? "ASC" : "DESC";
    const safePage = Math.max(1, Number(page) || 1);
    const safePageSize = Math.min(500, Math.max(1, Number(pageSize) || 50));
    const offset = (safePage - 1) * safePageSize;
    const total = this.db.prepare("SELECT COUNT(*) AS count FROM playlist" + whereSql).get(...params).count;
    const rows = this.db.prepare("SELECT * FROM playlist" + whereSql + " ORDER BY " + sortColumn + " " + order + " LIMIT ? OFFSET ?").all(...params, safePageSize, offset).map((row) => {
      const item = this.hydrate(row);
      if (parsed.subtitles.length) {
        const hit = this.findFirstSubtitleHit(item.id, parsed.subtitles.join(" "));
        if (hit) item.subtitle_hit = hit;
      }
      return item;
    });
    this.enrichTaxonomy(rows);
    const totalPages = Math.max(1, Math.ceil(total / safePageSize));
    return {
      results: rows,
      total_count: total,
      total_pages: totalPages,
      current_page: safePage,
      items: rows,
      total,
      page: safePage,
      pageSize: safePageSize,
      hasMore: offset + rows.length < total,
    };
  }

  getAllTags() {
    return this.db.prepare("SELECT tag FROM tags ORDER BY tag COLLATE NOCASE ASC").all().map((row) => row.tag);
  }

  getAllCategories() {
    return this.db.prepare("SELECT category FROM categories ORDER BY category COLLATE NOCASE ASC").all().map((row) => row.category);
  }

  ensureLink(table, valueTable, valueColumn, value, libraryHash) {
    let row = this.db.prepare("SELECT id FROM " + valueTable + " WHERE " + valueColumn + " = ?").get(value);
    if (!row) row = { id: this.db.prepare("INSERT INTO " + valueTable + "(" + valueColumn + ") VALUES (?)").run(value).lastInsertRowid };
    const existing = this.db.prepare("SELECT id FROM " + table + " WHERE libraryId = ? AND " + (table === "tag_links" ? "tagId" : "categoryId") + " = ?").get(libraryHash, row.id);
    if (!existing) this.db.prepare("INSERT INTO " + table + " (libraryId, " + (table === "tag_links" ? "tagId" : "categoryId") + ") VALUES (?, ?)").run(libraryHash, row.id);
  }

  updateLibraryItem(item) {
    if (!item?.hash) throw new Error("Library item hash is required.");
    const allowed = ["configuration", "title", "description", "thumbnail", "base64thumb", "filename", "playlist_index", "uploader", "uploader_id", "uploader_url", "license", "creators", "creator", "timestamp", "upload_date", "release_date", "release_timestamp", "release_year", "modified_timestamp", "modified_date", "channel", "channel_id", "channel_url", "channel_follower_count", "channel_is_verified", "location", "duration", "view_count", "like_count", "dislike_count", "repost_count", "average_rating", "comment_count", "age_limit", "categories", "tags", "cast", "is_favorite", "file_metadata", "file_size", "bitrate", "notes", "heatmap", "required_pin", "file_missing", "file_fingerprint", "status", "source_hash", "derived_type", "derived_params", "generated_at"];
    const entries = Object.entries(item).filter(([key, value]) => allowed.includes(key) && value !== undefined);
    const arrays = new Set(["categories", "tags", "cast", "heatmap"]);
    const objects = new Set(["file_metadata", "derived_params"]);
    const write = this.db.transaction(() => {
      if (entries.length) {
        const assignments = entries.map(([key]) => key + " = ?").join(", ");
        const values = entries.map(([key, value]) => arrays.has(key) || objects.has(key) ? JSON.stringify(value) : value);
        this.db.prepare("UPDATE playlist SET " + assignments + ", updatedAt = ? WHERE hash = ?").run(...values, new Date().toISOString(), item.hash);
      }
      if (Array.isArray(item.tags)) {
        this.db.prepare("DELETE FROM tag_links WHERE libraryId = ?").run(item.hash);
        for (const tag of item.tags) this.ensureLink("tag_links", "tags", "tag", tag, item.hash);
      }
      if (Array.isArray(item.categories)) {
        this.db.prepare("DELETE FROM category_links WHERE libraryId = ?").run(item.hash);
        for (const category of item.categories) this.ensureLink("category_links", "categories", "category", category, item.hash);
      }
    });
    write();
    return this.getLibraryItem(item.hash);
  }

  findMissingFiles(directory, options = {}) {
    const { walkMediaFiles, findBestMatch } = require("./relocation");
    const rows = this.db.prepare("SELECT hash, title, filename, file_size, file_missing FROM playlist WHERE file_missing = 1 AND filename IS NOT NULL AND filename != ''").all();
    const files = walkMediaFiles(directory, options).filter((file) => fs.existsSync(file.path));
    return rows.map((item) => {
      const match = findBestMatch(item, files);
      return {
        hash: item.hash,
        title: item.title,
        expected: item.filename,
        match: match?.best || null,
        ambiguous: Boolean(match?.ambiguous),
        candidates: match?.candidates || [],
      };
    });
  }

  applyRelocationMatches(matches) {
    const applied = [];
    const skipped = [];
    for (const entry of matches || []) {
      if (!entry || !entry.hash || !entry.match || entry.ambiguous) { skipped.push(entry?.hash); continue; }
      const updated = this.relocateFile(entry.hash, entry.match.path);
      applied.push(updated);
    }
    return { applied, skipped };
  }

  getDerivedItems(sourceHash) {
    if (!sourceHash) return [];
    const items = this.db.prepare("SELECT * FROM playlist WHERE source_hash = ? ORDER BY generated_at DESC, createdAt DESC").all(sourceHash).map((row) => this.hydrate(row));
    return this.enrichTaxonomy(items);
  }

  addManyTags(hashes, { tags = [], categories = [], mode = "append" } = {}) {
    if (!Array.isArray(hashes) || !hashes.length) return [];
    const results = [];
    for (const hash of hashes) {
      const item = this.getLibraryItem(hash);
      if (!item) continue;
      const nextTags = mode === "replace" ? [...tags] : [...new Set([...(item.tags || []), ...tags])];
      const nextCategories = mode === "replace" ? [...categories] : [...new Set([...(item.categories || []), ...categories])];
      results.push(this.updateLibraryItem({ hash, tags: nextTags, categories: nextCategories }));
    }
    return results;
  }

  updateManyItems(items) {
    if (!Array.isArray(items)) return [];
    const results = [];
    for (const item of items) {
      if (item && item.hash) results.push(this.updateLibraryItem(item));
    }
    return results;
  }

  removeManyByHash(hashes) {
    if (!Array.isArray(hashes) || !hashes.length) return 0;
    const result = this.db.prepare("DELETE FROM playlist WHERE hash IN (" + hashes.map(() => "?").join(", ") + ")").run(...hashes);
    return result.changes;
  }

  relocateFile(hash, filePath) {
    if (!hash || !filePath) throw new Error("Library item hash and file path are required.");
    const result = this.db.prepare("UPDATE playlist SET filename = ?, file_missing = 0, file_fingerprint = '', updatedAt = ? WHERE hash = ?").run(filePath, new Date().toISOString(), hash);
    if (!result.changes) throw new Error("Library item not found.");
    return this.getLibraryItem(hash);
  }

  removeItemByHash(hash) {
    const hashes = Array.isArray(hash) ? hash : [hash];
    if (!hashes.length) return false;
    const result = this.db.prepare("DELETE FROM playlist WHERE hash IN (" + hashes.map(() => "?").join(", ") + ")").run(...hashes);
    return result.changes > 0;
  }

  addOrUpdatePointOfInterest(item) {
    // 书签写入 UI 只传时间/标题；visibility/source 必须有数据库可接受默认值。
    const poi = {
      playlist_id: item.playlist_id,
      asset_hash: item.asset_hash || null,
      t_ms: Number(item.t_ms) || 0,
      end_t_ms: item.end_t_ms ?? null,
      type: item.type || "bookmark",
      title: item.title || "",
      description: item.description || null,
      payload: item.payload ? JSON.stringify(item.payload) : null,
      author: item.author || null,
      source: item.source || "user",
      visibility: item.visibility === undefined || item.visibility === null ? 1 : Number(item.visibility) ? 1 : 0,
    };
    if (item.id) {
      this.db.prepare("UPDATE points_of_interest SET playlist_id=?, asset_hash=?, t_ms=?, end_t_ms=?, type=?, title=?, description=?, payload=?, author=?, source=?, visibility=? WHERE id=?").run(poi.playlist_id, poi.asset_hash, poi.t_ms, poi.end_t_ms, poi.type, poi.title, poi.description, poi.payload, poi.author, poi.source, poi.visibility, item.id);
      return item.id;
    }
    return Number(this.db.prepare("INSERT INTO points_of_interest (playlist_id, asset_hash, t_ms, end_t_ms, type, title, description, payload, author, source, visibility, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(poi.playlist_id, poi.asset_hash, poi.t_ms, poi.end_t_ms, poi.type, poi.title, poi.description, poi.payload, poi.author, poi.source, poi.visibility, new Date().toISOString(), new Date().toISOString()).lastInsertRowid);
  }

  getPointsOfInterestForPlaylist(playlistId) {
    return this.db.prepare("SELECT * FROM points_of_interest WHERE playlist_id = ? ORDER BY t_ms ASC").all(playlistId).map((item) => {
      if (typeof item.payload === "string") { try { item.payload = JSON.parse(item.payload); } catch {} }
      return item;
    });
  }

  deletePointOfInterest(id) {
    return this.db.prepare("DELETE FROM points_of_interest WHERE id = ?").run(id).changes;
  }

  persistSubtitleTrack(track) {
    const cues = JSON.stringify(track.cues || []);
    const plainText = (track.cues || []).map((cue) => String(cue.text || "").replace(/\s+/g, " ").trim()).filter(Boolean).join(" ");
    const result = this.db.prepare("INSERT INTO subtitles(playlist_id,asset_hash,lang,source,format,cues_json,plain_text,createdAt) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(playlist_id,lang,source) DO UPDATE SET asset_hash=excluded.asset_hash,format=excluded.format,cues_json=excluded.cues_json,plain_text=excluded.plain_text,createdAt=excluded.createdAt").run(track.playlistId, track.assetHash, track.lang, track.source, track.format, cues, plainText, new Date().toISOString());
    if (result.lastInsertRowid && result.changes) return Number(result.lastInsertRowid);
    return Number(this.db.prepare("SELECT id FROM subtitles WHERE playlist_id=? AND lang=? AND source=?").get(track.playlistId, track.lang, track.source)?.id || 0);
  }

  getPlaylistIdByHash(hash) {
    return this.db.prepare("SELECT id FROM playlist WHERE hash = ?").get(hash)?.id ?? null;
  }

  deleteSubtitleTracks(playlistId, { keepLocal = false } = {}) {
    const filter = keepLocal ? " AND source NOT LIKE 'local-%'" : "";
    return this.db.prepare("DELETE FROM subtitles WHERE playlist_id = ?" + filter).run(playlistId).changes;
  }

  getSubtitleTracksForPlaylist(playlistId) {
    return this.db.prepare("SELECT * FROM subtitles WHERE playlist_id = ? ORDER BY lang ASC, source ASC").all(playlistId).map((track) => {
      let cues = [];
      try { cues = JSON.parse(track.cues_json || "[]"); } catch {}
      return { id: track.id, playlist_id: track.playlist_id, asset_hash: track.asset_hash, lang: track.lang, source: track.source, format: track.format, cues, plain_text: track.plain_text, createdAt: track.createdAt };
    });
  }

  findFirstSubtitleHit(playlistId, query) {
    const tokens = tokenizeSearchText(query);
    if (!tokens.length) return null;
    const ftsQuery = buildSafeFtsQuery(query);
    const rows = this.database.ftsAvailable && ftsQuery && !CJK_PATTERN.test(query)
      ? this.db.prepare("SELECT s.lang, s.cues_json FROM subtitles s JOIN subtitles_fts fts ON fts.rowid=s.id WHERE s.playlist_id=? AND subtitles_fts MATCH ? ORDER BY s.lang ASC").all(playlistId, ftsQuery)
      : this.db.prepare("SELECT s.lang, s.cues_json FROM subtitles s WHERE s.playlist_id=? ORDER BY s.lang ASC").all(playlistId);
    for (const row of rows) {
      let cues = [];
      try { cues = JSON.parse(row.cues_json || "[]"); } catch { continue; }
      for (const cue of cues) {
        const text = String(cue.text || "").toLowerCase();
        if (text && tokens.every((token) => text.includes(token))) return { t_ms: cue.t_ms, end_t_ms: cue.end_t_ms, text: cue.text, lang: row.lang };
      }
    }
    return null;
  }


  getFileCheckRows() {
    return this.db.prepare("SELECT hash, filename, file_size, file_missing, file_fingerprint FROM playlist WHERE filename IS NOT NULL AND filename != ''").all();
  }

  applyFileCheckResults(results) {
    const tx = this.db.transaction(() => {
      for (const result of results) {
        const missing = result.size === null || result.size === undefined ? 1 : 0;
        this.db.prepare("UPDATE playlist SET file_missing = ?, file_fingerprint = ? WHERE hash = ?").run(missing, result.fingerprint || "", result.hash);
      }
    });
    tx();
    return results.length;
  }

  async statFiles(rows, options = {}) {
    const batchSize = options.sizeBatch || 25;
    const fingerprintBatch = options.fingerprintBatch || 5;
    const sizeOf = options.stat || ((file) => new Promise((resolve) => fs.stat(file, (error, stats) => resolve(stats && stats.isFile() ? stats.size : null))));
    const fingerprintOf = options.fingerprint || (async (file, size) => {
      try {
        const handle = await fs.promises.open(file, "r");
        try {
          const hash = crypto.createHash("sha1");
          hash.update(String(size));
          const head = Buffer.alloc(Math.min(1024 * 1024, size));
          await handle.read(head, 0, head.length, 0);
          hash.update(head);
          if (size > head.length) {
            const tail = Buffer.alloc(Math.min(1024 * 1024, size - head.length));
            await handle.read(tail, 0, tail.length, size - tail.length);
            hash.update(tail);
          }
          return hash.digest("hex");
        } finally { await handle.close(); }
      } catch { return ""; }
    });
    const progress = options.onProgress || (() => {});
    const sizes = new Array(rows.length);
    for (let index = 0; index < rows.length; index += batchSize) {
      const batch = rows.slice(index, index + batchSize);
      const values = await Promise.all(batch.map((row) => sizeOf(row.filename)));
      values.forEach((value, offset) => { sizes[index + offset] = value; });
      progress({ checked: Math.min(index + batchSize, rows.length), total: rows.length });
    }
    const counts = new Map();
    rows.forEach((row, index) => { if (sizes[index] !== null && sizes[index] !== undefined) counts.set(sizes[index], (counts.get(sizes[index]) || 0) + 1); });
    const fingerprints = new Array(rows.length).fill("");
    const ambiguous = rows.map((row, index) => index).filter((index) => sizes[index] !== null && sizes[index] !== undefined && (counts.get(sizes[index]) || 0) > 1 && !rows[index].file_fingerprint);
    const total = rows.length + ambiguous.length;
    for (let index = 0; index < ambiguous.length; index += fingerprintBatch) {
      const batch = ambiguous.slice(index, index + fingerprintBatch);
      const values = await Promise.all(batch.map((rowIndex) => fingerprintOf(rows[rowIndex].filename, sizes[rowIndex])));
      values.forEach((value, offset) => { fingerprints[batch[offset]] = value; });
      progress({ checked: rows.length + Math.min(index + fingerprintBatch, ambiguous.length), total });
    }
    const updates = [];
    rows.forEach((row, index) => {
      const size = sizes[index];
      const missing = size === null || size === undefined ? 1 : 0;
      const changed = size === null ? !row.file_missing : Boolean(row.file_missing) || size !== Number(row.file_size) || fingerprints[index] !== row.file_fingerprint;
      if (changed) updates.push({ hash: row.hash, size, fingerprint: fingerprints[index], missing });
    });
    return updates;
  }

  async checkLibraryFiles(options = {}) {
    const rows = this.getFileCheckRows();
    const updates = await this.statFiles(rows, options);
    this.applyFileCheckResults(updates);
    this.database.setMeta("lastFileCheckAt", new Date().toISOString());
    return this.getLibraryMetrics(options);
  }

  getConfigurations() {
    return this.db.prepare("SELECT DISTINCT configuration FROM playlist").all().map((row) => row.configuration);
  }

  getMetricsRows() {
    return this.db.prepare("SELECT hash, title, COALESCE(uploader, '') AS uploader, configuration, COALESCE(filename, '') AS filename, COALESCE(file_size, 0) AS file_size, COALESCE(duration, 0) AS duration, COALESCE(bitrate, 0) AS bitrate, createdAt, (required_pin IS NOT NULL AND required_pin != '') AS is_pinned, file_missing, file_fingerprint FROM playlist").all();
  }

  getMetricsCounts() {
    return this.db.prepare("SELECT (SELECT COUNT(DISTINCT playlist_id) FROM subtitles) AS withSubtitles, (SELECT COUNT(DISTINCT playlist_id) FROM points_of_interest WHERE visibility = 1) AS withBookmarks, (SELECT COUNT(*) FROM playlist WHERE notes IS NOT NULL AND notes != '') AS withNotes, (SELECT COUNT(*) FROM playlist WHERE is_favorite = 1) AS favorites, (SELECT COUNT(*) FROM playlist WHERE required_pin IS NOT NULL AND required_pin != '') AS pinProtected").get();
  }

  getLastFileCheckAt() {
    return this.database.getMeta("lastFileCheckAt", null);
  }

  getLibraryMetrics(options = {}) {
    const rows = this.getMetricsRows();
    const counts = this.getMetricsCounts();
    const lower = (value) => String(value || "").replace(/[A-Z]/g, (char) => char.toLowerCase());
    const aggregate = (map) => Array.from(map.values()).map(({ bitrateSum, bitrateCount, ...rest }) => ({ ...rest, avgBitrate: bitrateCount > 0 ? Math.round(bitrateSum / bitrateCount) : 0 })).sort((a, b) => b.size - a.size);
    const summarize = (groups) => ({ groups: groups.length, items: groups.reduce((sum, group) => sum + group.length, 0), reclaimable: groups.reduce((sum, group) => sum + group.reduce((inner, value) => inner + value, 0) - Math.max(...group), 0) });
    const byConfiguration = new Map();
    const byUploader = new Map();
    const largest = [];
    let missingFileCount = 0;
    let diskSize = 0;
    let totalDuration = 0;
    const months = new Map();
    const now = new Date();
    for (let offset = 11; offset >= 0; offset--) {
      const date = new Date(now.getFullYear(), now.getMonth() - offset, 1);
      const key = date.getFullYear() + "-" + String(date.getMonth() + 1).padStart(2, "0");
      months.set(key, { month: key, count: 0, size: 0 });
    }
    for (const row of rows) {
      const duration = Number(row.duration) || 0;
      const bitrate = Number(row.bitrate) || 0;
      const size = row.file_missing ? 0 : Number(row.file_size) || 0;
      if (row.file_missing) missingFileCount++;
      totalDuration += duration;
      diskSize += size;
      const bump = (map, key) => {
        let entry = map.get(key);
        if (!entry) { entry = { key, count: 0, size: 0, duration: 0, avgBitrate: 0, bitrateSum: 0, bitrateCount: 0 }; map.set(key, entry); }
        entry.count++;
        entry.size += size;
        entry.duration += duration;
        if (bitrate > 0) { entry.bitrateSum += bitrate; entry.bitrateCount++; }
      };
      bump(byConfiguration, row.configuration);
      if (!row.is_pinned) {
        if (row.uploader && row.uploader !== "NA") bump(byUploader, row.uploader);
        if (size > 0) largest.push({ hash: row.hash, title: row.title, uploader: row.uploader === "NA" ? "" : row.uploader, configuration: row.configuration, size });
      }
      const month = months.get(String(row.createdAt || "").slice(0, 7));
      if (month) { month.count++; month.size += size; }
    }
    const fingerprints = new Map();
    for (const row of rows) {
      if (!row.file_fingerprint || row.file_missing) continue;
      const list = fingerprints.get(row.file_fingerprint) || [];
      list.push(Number(row.file_size) || 0);
      fingerprints.set(row.file_fingerprint, list);
    }
    const duplicateGroups = Array.from(fingerprints.values()).filter((group) => group.length > 1);
    const similarRows = rows.filter((row) => Number(row.duration) > 0)
      .map((row) => ({ title: lower(row.title || ""), duration: Number(row.duration), size: row.file_missing ? 0 : Number(row.file_size) || 0 }))
      .sort((a, b) => (a.title < b.title ? -1 : a.title > b.title ? 1 : a.duration - b.duration));
    const similarGroups = [];
    let current = [];
    similarRows.forEach((row, index) => {
      const previous = similarRows[index - 1];
      if (previous && previous.title === row.title && row.duration - previous.duration <= 1) current.push(row.size);
      else { if (current.length > 1) similarGroups.push(current); current = [row.size]; }
    });
    if (current.length > 1) similarGroups.push(current);
    return {
      duplicates: summarize(duplicateGroups),
      similar: summarize(similarGroups),
      itemCount: rows.length,
      diskSize,
      totalDuration,
      byConfiguration: aggregate(byConfiguration),
      byUploader: aggregate(byUploader).slice(0, 8),
      largest: largest.sort((a, b) => b.size - a.size).slice(0, 10),
      addedByMonth: Array.from(months.values()),
      missingFileCount,
      lastFileCheckAt: this.getLastFileCheckAt(),
      fileCheck: options.fileCheck || null,
      withSubtitles: Number(counts.withSubtitles) || 0,
      withBookmarks: Number(counts.withBookmarks) || 0,
      withNotes: Number(counts.withNotes) || 0,
      favorites: Number(counts.favorites) || 0,
      pinProtected: Number(counts.pinProtected) || 0,
    };
  }
}

module.exports = { LibraryRepository };
