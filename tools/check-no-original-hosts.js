#!/usr/bin/env node
"use strict";
// 第 14 节验收：发布内容不得包含原作者服务器地址或推广页面。
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const appRoot = path.join(ROOT, "app");
const resources = ["dist", "dist-verify"].map((dir) => path.join(appRoot, dir, "win-unpacked", "resources"));
const roots = [path.join(appRoot, "src"), ...resources.map((dir) => path.join(dir, "app"))];
// 拆分拼接，避免检查脚本自身命中。
const FORBIDDEN_HOSTS = ["stacher" + ".io", "patreon" + ".com"];
const SKIP_DIRS = new Set(["node_modules", ".git", "renderer-original", "preload-original"]);
// 退役的原版界面不打包，也不在运行时加载；检查目标是随包发布的代码。
const TEXT_EXT = new Set([".js", ".mjs", ".cjs", ".json", ".html", ".css", ".md", ".txt", ".sql", ".yml", ".yaml"]);

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (TEXT_EXT.has(path.extname(entry.name).toLowerCase())) out.push(full);
  }
  return out;
}

const findings = [];
let scanned = 0;
function scan(file, text) {
  scanned += 1;
  for (const host of FORBIDDEN_HOSTS) {
    let index = text.indexOf(host);
    while (index !== -1) {
      const line = text.slice(0, index).split("\n").length;
      findings.push({ file: path.relative(ROOT, file), line, host });
      index = text.indexOf(host, index + 1);
    }
  }
}

for (const root of roots) {
  for (const file of walk(root)) {
    scan(file, fs.readFileSync(file, "utf8"));
  }
}
for (const directory of resources) {
  const archive = path.join(directory, "app.asar");
  if (!fs.existsSync(archive)) continue;
  const asar = require(require.resolve("@electron/asar", { paths: [appRoot] }));
  for (const archived of asar.listPackage(archive)) {
    const file = archived.slice(1);
    if (file.split(path.sep).some((part) => SKIP_DIRS.has(part))) continue;
    if (TEXT_EXT.has(path.extname(file).toLowerCase()) && typeof asar.statFile(archive, file).size === "number") {
      scan(path.join(archive, file), asar.extractFile(archive, file).toString("utf8"));
    }
  }
}

if (findings.length > 0) {
  console.error("Found references to the original author's servers:");
  for (const item of findings) console.error(`  ${item.file}:${item.line} -> ${item.host}`);
  process.exitCode = 1;
} else {
  console.log(`No original-author hosts in ${scanned} shipped source files.`);
}
