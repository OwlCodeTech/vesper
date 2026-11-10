"use strict";

const fs = require("fs");
const path = require("path");

const MEDIA_EXTENSIONS = new Set([
  "mp4", "mkv", "webm", "mov", "avi", "m4v", "ts", "wmv", "flv", "mpg", "mpeg",
  "mp3", "m4a", "flac", "wav", "aac", "ogg", "opus", "wma", "mka",
  "gif", "jpg", "jpeg", "png", "webp", "bmp", "avif",
]);

function isMediaFile(filePath) {
  return MEDIA_EXTENSIONS.has(path.extname(String(filePath || "")).slice(1).toLowerCase());
}

function collectMediaFiles(inputs, options = {}) {
  const maxFiles = Math.max(1, Number(options.maxFiles) || 5000);
  const maxDepth = Math.max(1, Number(options.maxDepth) || 16);
  const skipHidden = options.skipHidden !== false;
  const output = [];
  const seen = new Set();
  const visit = (entry, depth) => {
    if (output.length >= maxFiles) return;
    let stat;
    try { stat = fs.statSync(entry); } catch { return; }
    if (stat.isFile()) {
      if (isMediaFile(entry)) {
        const key = path.resolve(entry);
        if (!seen.has(key)) { seen.add(key); output.push(entry); }
      }
      return;
    }
    if (!stat.isDirectory() || depth >= maxDepth) return;
    let names;
    try { names = fs.readdirSync(entry); } catch { return; }
    for (const name of names) {
      if (skipHidden && name.startsWith(".")) continue;
      visit(path.join(entry, name), depth + 1);
      if (output.length >= maxFiles) break;
    }
  };
  for (const input of Array.isArray(inputs) ? inputs : []) {
    if (input) visit(String(input), 0);
    if (output.length >= maxFiles) break;
  }
  return output;
}

module.exports = { MEDIA_EXTENSIONS, isMediaFile, collectMediaFiles };
