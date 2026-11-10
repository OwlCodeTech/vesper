"use strict";

// 第 15 节：批量标签差异计算。纯函数，供界面与测试复用。
function normalizeList(values) {
  return [...new Set((Array.isArray(values) ? values : []).map((value) => String(value || "").trim()).filter(Boolean))];
}

function computeBulkDiff(items, payload = {}) {
  const tags = normalizeList(payload.tags);
  const categories = normalizeList(payload.categories);
  const mode = payload.mode === "replace" ? "replace" : "append";
  const rows = (Array.isArray(items) ? items : []).map((item) => {
    const beforeTags = normalizeList(item.tags);
    const beforeCategories = normalizeList(item.categories);
    const nextTags = mode === "replace" ? tags : normalizeList([...beforeTags, ...tags]);
    const nextCategories = mode === "replace" ? categories : normalizeList([...beforeCategories, ...categories]);
    return {
      hash: item.hash,
      title: item.title || item.filename || "未命名",
      beforeTags,
      beforeCategories,
      nextTags,
      nextCategories,
      addedTags: nextTags.filter((tag) => !beforeTags.includes(tag)),
      removedTags: beforeTags.filter((tag) => !nextTags.includes(tag)),
      addedCategories: nextCategories.filter((value) => !beforeCategories.includes(value)),
      removedCategories: beforeCategories.filter((value) => !nextCategories.includes(value)),
      changed: JSON.stringify(nextTags) !== JSON.stringify(beforeTags) || JSON.stringify(nextCategories) !== JSON.stringify(beforeCategories),
    };
  });
  return {
    mode,
    rows,
    changedCount: rows.filter((row) => row.changed).length,
    unchangedCount: rows.filter((row) => !row.changed).length,
  };
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { computeBulkDiff, normalizeList };
}
if (typeof window !== "undefined") {
  window.BulkDiff = { computeBulkDiff, normalizeList };
}
