"use strict";

function pickRecent(items, limit = 8) {
  const source = Array.isArray(items) ? items.filter((item) => item && typeof item === "object") : [];
  const max = Math.max(0, Number(limit) || 0);
  return [...source]
    .sort((left, right) => {
      const a = new Date(left.createdAt || left.created_at || 0).getTime() || 0;
      const b = new Date(right.createdAt || right.created_at || 0).getTime() || 0;
      return b - a;
    })
    .slice(0, max);
}

if (typeof module !== "undefined" && module.exports) module.exports = { pickRecent };
if (typeof window !== "undefined") window.RecentShelf = { pickRecent };
