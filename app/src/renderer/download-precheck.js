"use strict";

function normalizeDownloadUrl(value) {
  try {
    const url = new URL(String(value || "").trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    url.hash = "";
    return url.toString();
  } catch { return ""; }
}

function alreadyInLibrary(url, existingUrls) {
  const target = normalizeDownloadUrl(url);
  if (!target) return false;
  return (Array.isArray(existingUrls) ? existingUrls : []).some((value) => normalizeDownloadUrl(value) === target);
}

function partitionNewTargets(targets, existingUrls) {
  const list = Array.isArray(targets) ? targets : [];
  const fresh = [];
  const skipped = [];
  for (const target of list) {
    if (alreadyInLibrary(target, existingUrls)) skipped.push(target);
    else fresh.push(target);
  }
  return { fresh, skipped };
}

if (typeof module !== "undefined" && module.exports) module.exports = { normalizeDownloadUrl, alreadyInLibrary, partitionNewTargets };
if (typeof window !== "undefined") window.DownloadPrecheck = { normalizeDownloadUrl, alreadyInLibrary, partitionNewTargets };
