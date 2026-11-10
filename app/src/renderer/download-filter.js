"use strict";

function filterDownloads(items, options = {}) {
  const filter = options.filter || "all";
  const query = String(options.search || "").trim().toLowerCase();
  return (Array.isArray(items) ? items : []).filter((item) => {
    if (item?.metadata?.is_cleared) return false;
    const state = item?.state || "ready";
    if (filter !== "all" && state !== filter) return false;
    if (!query) return true;
    const haystack = [item?.metadata?.title, item?.metadata?.url, item?.metadata?.filename, item?.url].filter(Boolean).join(" ").toLowerCase();
    return haystack.includes(query);
  });
}

if (typeof module !== "undefined" && module.exports) module.exports = { filterDownloads };
if (typeof window !== "undefined") window.DownloadFilter = { filterDownloads };
