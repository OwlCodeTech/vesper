"use strict";

const VIEWS = { "1": "downloads", "2": "tools", "3": "library", "4": "subscriptions", "5": "settings" };

function resolveShortcut(event) {
  if (!event) return null;
  const modifier = Boolean(event.ctrlKey || event.metaKey);
  const key = String(event.key || "").toLowerCase();
  if (event.key === "Escape" && !modifier) return "close";
  if (!modifier) return null;
  if (key === "l" && event.shiftKey) return "open-last-log";
  if (key === "l") return "focus-url";
  if (key === "enter") return "submit-url";
  if (key === "f") return "focus-library-search";
  if (key === "a") return "select-page";
  if (VIEWS[key] && !event.shiftKey) return "view-" + VIEWS[key];
  return null;
}

if (typeof module !== "undefined" && module.exports) module.exports = { resolveShortcut, VIEWS };
if (typeof window !== "undefined") window.Shortcuts = { resolveShortcut, VIEWS };
