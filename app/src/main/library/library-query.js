"use strict";

const CJK_PATTERN = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

function tokenizeSearchText(input) {
  const tokens = String(input || "").split(/[^\p{L}\p{N}]+/u).map((value) => value.toLowerCase()).filter(Boolean);
  return tokens.filter((value) => value.length >= 2 || CJK_PATTERN.test(value)).filter((value) => !["and", "or", "not", "near"].includes(value));
}

function parseLibraryQuery(input = "", initialTags = [], initialCategories = []) {
  const filters = [];
  const params = [];
  const tags = [...initialTags];
  const categories = [...initialCategories];
  const bookmarks = [];
  const subtitles = [];
  let has = null;
  let text = String(input || "").trim();

  const consume = (prefix, handler) => {
    if (!text.includes(prefix)) return;
    const kept = [];
    for (const token of text.split(/\s+/)) {
      if (token.startsWith(prefix)) handler(token.slice(prefix.length));
      else kept.push(token);
    }
    text = kept.join(" ").trim();
  };

  consume("from:", (value) => {
    filters.push("playlist.uploader = ? COLLATE NOCASE");
    params.push(value.replaceAll("_", " "));
  });
  consume("date:", (value) => {
    filters.push("DATE(playlist.createdAt) = DATE(?)");
    params.push(value);
  });
  if (text.includes("dateRange:")) {
    const kept = [];
    for (const token of text.split(/\s+/)) {
      if (token.startsWith("dateRange:") && token.slice(10).includes("_")) {
        const [from, to] = token.slice(10).split("_");
        filters.push("DATE(playlist.createdAt) >= DATE(?)");
        params.push(from.trim());
        filters.push("DATE(playlist.createdAt) <= DATE(?)");
        params.push(to.trim());
      } else kept.push(token);
    }
    text = kept.join(" ").trim();
  }
  consume("tag:", (value) => tags.push(value.replaceAll("_", " ")));
  consume("category:", (value) => categories.push(value.replaceAll("_", " ")));
  consume("bookmark:", (value) => {
    const normalized = value.replaceAll("_", " ");
    if (normalized) bookmarks.push(normalized);
  });
  consume("subtitle:", (value) => {
    const normalized = value.replaceAll("_", " ");
    if (normalized) subtitles.push(normalized);
  });
  consume("has:", (value) => { has = value.replaceAll("_", " ").toLowerCase(); });
  consume("channel:", (value) => {
    filters.push("playlist.channel = ? COLLATE NOCASE");
    params.push(value.replaceAll("_", " "));
  });
  consume("playlist:", (value) => {
    filters.push("playlist.parentHash = ?");
    params.push(value);
  });
  consume("duration:", (value) => {
    if (value.startsWith(">")) {
      const amount = Number.parseInt(value.slice(1), 10);
      if (Number.isFinite(amount)) { filters.push("playlist.duration > ?"); params.push(amount); }
    } else if (value.startsWith("<")) {
      const amount = Number.parseInt(value.slice(1), 10);
      if (Number.isFinite(amount)) { filters.push("playlist.duration < ?"); params.push(amount); }
    } else if (value.includes("-")) {
      const [from, to] = value.split("-").map((part) => Number.parseInt(part, 10));
      if (Number.isFinite(from) && Number.isFinite(to)) { filters.push("playlist.duration BETWEEN ? AND ?"); params.push(from, to); }
    } else {
      const amount = Number.parseInt(value, 10);
      if (Number.isFinite(amount)) { filters.push("playlist.duration = ?"); params.push(amount); }
    }
  });

  const tokens = tokenizeSearchText(text);
  return { text, tokens, filters, params, tags, categories, bookmarks, subtitles, has };
}

function buildSafeFtsQuery(input, orMode = false) {
  if (!input) return null;
  const tokens = tokenizeSearchText(input);
  return tokens.length ? tokens.map((value) => (value.includes("*") ? value : value + "*")).join(orMode ? " OR " : " ") : null;
}

module.exports = { parseLibraryQuery, buildSafeFtsQuery, tokenizeSearchText, CJK_PATTERN };
