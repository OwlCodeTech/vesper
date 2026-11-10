"use strict";

function matchesSettingQuery(text, query) {
  const normalized = String(query || "").trim().toLowerCase();
  if (!normalized) return true;
  const haystack = String(text || "").toLowerCase();
  return normalized.split(/\s+/).filter(Boolean).every((token) => haystack.includes(token));
}

if (typeof module !== "undefined" && module.exports) module.exports = { matchesSettingQuery };
if (typeof window !== "undefined") window.SettingsSearch = { matchesSettingQuery };
