"use strict";

const fs = require("fs");
const path = require("path");

function atomicWriteFile(filePath, data, options = {}) {
  const target = path.resolve(String(filePath));
  const temp = target + ".tmp-" + process.pid + "-" + Date.now();
  fs.mkdirSync(path.dirname(target), { recursive: true });
  try {
    fs.writeFileSync(temp, data, options.encoding || "utf8");
    fs.renameSync(temp, target);
    return target;
  } catch (error) {
    try { fs.rmSync(temp, { force: true }); } catch {}
    throw error;
  }
}

function readJsonFile(filePath, fallback) {
  try {
    const text = fs.readFileSync(filePath, "utf8");
    const parsed = JSON.parse(text);
    return parsed === null || parsed === undefined ? fallback : parsed;
  } catch {
    return fallback;
  }
}

function writeJsonFile(filePath, value, options = {}) {
  return atomicWriteFile(filePath, JSON.stringify(value, null, options.pretty ? 2 : 0) + (options.trailingNewline ? "\n" : ""), { encoding: "utf8" });
}

module.exports = { atomicWriteFile, readJsonFile, writeJsonFile };
