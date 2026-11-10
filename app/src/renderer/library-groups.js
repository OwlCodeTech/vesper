"use strict";

function labelForDate(date, now) {
  const created = new Date(date);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterday = new Date(today); yesterday.setDate(today.getDate() - 1);
  const weekStart = new Date(today); weekStart.setDate(today.getDate() - 6);
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  if (created >= today) return { key: "today", label: "今天" };
  if (created >= yesterday) return { key: "yesterday", label: "昨天" };
  if (created >= weekStart) return { key: "this-week", label: "最近 7 天" };
  if (created >= monthStart) return { key: "this-month", label: "本月" };
  return { key: created.getFullYear() + "-" + String(created.getMonth() + 1).padStart(2, "0"), label: created.getFullYear() + " 年 " + (created.getMonth() + 1) + " 月" };
}

function playlistLabel(item, playlistTitles) {
  const parent = item.parentHash || "";
  const configured = playlistTitles && typeof playlistTitles === "object" ? playlistTitles[parent] : "";
  if (configured) return configured;
  if (item.playlist_title && item.playlist_title !== "NA") return item.playlist_title;
  if (item.playlistTitle && item.playlistTitle !== "NA") return item.playlistTitle;
  return "";
}

function groupItems(items, groupBy, now = new Date(), playlistTitles = null) {
  const source = Array.isArray(items) ? items : [];
  const groups = new Map();
  const add = (key, label, item) => {
    if (!groups.has(key)) groups.set(key, { key, label, items: [] });
    groups.get(key).items.push(item);
  };
  for (const item of source) {
    if (groupBy === "uploader") {
      const value = item.uploader || item.channel || "未知上传者";
      add(value, value, item);
    } else if (groupBy === "tag") {
      const value = Array.isArray(item.tags) && item.tags.length ? item.tags[0] : "未分类标签";
      add(value, value, item);
    } else if (groupBy === "playlist") {
      const independent = !item.parentHash || item.parentHash === item.hash;
      const value = independent ? "__independent__" : item.parentHash;
      const title = independent ? "独立媒体" : (playlistLabel(item, playlistTitles) || "播放列表 " + String(value).slice(0, 8));
      add(value, title, item);
    } else {
      const bucket = labelForDate(item.createdAt || item.created_at || 0, now);
      add(bucket.key, bucket.label, item);
    }
  }
  return [...groups.values()].map((group) => ({ ...group, count: group.items.length }));
}

if (typeof module !== "undefined" && module.exports) module.exports = { groupItems, labelForDate, playlistLabel };
if (typeof window !== "undefined") window.LibraryGroups = { groupItems, labelForDate, playlistLabel };
