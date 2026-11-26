"use strict";

const fs = require("fs");
const path = require("path");

// 第 15 节：目录扫描重新定位。只接受文件（不是目录），按名称/大小/目录特征评分。
function walkMediaFiles(root, options = {}) {
  const maxDepth = options.maxDepth ?? 4;
  const maxFiles = options.maxFiles ?? 20000;
  const include = options.include || /.(mp4|mkv|webm|avi|mov|m4v|wmv|flv|ts|mpg|mpeg|mp3|m4a|flac|wav|aac|ogg|opus|gif)$/i;
  const results = [];
  const queue = [{ dir: root, depth: 0 }];
  while (queue.length && results.length < maxFiles) {
    const { dir, depth } = queue.shift();
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (results.length >= maxFiles) break;
      if (entry.name.startsWith(".")) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (depth < maxDepth) queue.push({ dir: full, depth: depth + 1 });
      } else if (entry.isFile() && include.test(entry.name)) {
        let size = null;
        try { size = fs.statSync(full).size; } catch {}
        results.push({ path: full, name: entry.name, size });
      }
    }
  }
  return results;
}

function normalizeName(value) {
  return String(value || "").toLowerCase().replace(/\.[^.]+$/, "").replace(/[^a-z0-9\u4e00-\u9fff]+/g, "");
}

function scoreMatch(item, candidate) {
  if (!item || !candidate) return -Infinity;
  const expected = path.basename(String(item.filename || ""));
  const expectedName = normalizeName(expected);
  const actualName = normalizeName(candidate.name);
  let score = 0;
  if (expectedName && expectedName === actualName) score += 100;
  else if (expectedName && (actualName.includes(expectedName) || expectedName.includes(actualName))) score += 55;
  else return -Infinity;
  if (Number(item.file_size) > 0 && Number(candidate.size) > 0) {
    if (Number(item.file_size) === Number(candidate.size)) score += 60;
    else if (Math.abs(Number(candidate.size) - Number(item.file_size)) <= Math.max(1024, Number(item.file_size) * 0.005)) score += 20;
    else score -= 40;
  }
  if (path.extname(expected).toLowerCase() === path.extname(candidate.name).toLowerCase()) score += 10;
  return score;
}

function findBestMatch(item, files) {
  const candidates = files.map((file) => ({ ...file, score: scoreMatch(item, file) }))
    .filter((file) => Number.isFinite(file.score))
    .sort((a, b) => b.score - a.score);
  if (!candidates.length) return null;
  return {
    best: candidates[0],
    ambiguous: candidates.length > 1 && candidates[0].score === candidates[1].score,
    candidates: candidates.slice(0, 5),
  };
}

module.exports = { walkMediaFiles, scoreMatch, findBestMatch, normalizeName };
