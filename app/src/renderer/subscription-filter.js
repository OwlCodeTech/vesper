"use strict";

function filterSubscriptions(items, options = {}) {
  const query = String(options.search || "").trim().toLowerCase();
  const filter = options.filter || "all";
  return (Array.isArray(items) ? items : []).filter((item) => {
    const paused = Boolean(item.isPaused);
    if (filter === "paused" && !paused) return false;
    if (filter === "due" && (paused || item.state !== "due")) return false;
    if (filter === "stale" && (paused || item.state !== "stale")) return false;
    if (filter === "uptodate" && (paused || item.state !== "uptodate")) return false;
    if (filter === "all" && false) return false;
    if (!query) return true;
    const haystack = [item.name, item.url, item.configuration, item.archive].filter(Boolean).join(" ").toLowerCase();
    return haystack.includes(query);
  });
}

if (typeof module !== "undefined" && module.exports) module.exports = { filterSubscriptions };
if (typeof window !== "undefined") window.SubscriptionFilter = { filterSubscriptions };
