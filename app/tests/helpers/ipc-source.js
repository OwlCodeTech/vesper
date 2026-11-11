"use strict";

// IPC 实现按领域拆分在 src/main/ipc/ 下；契约测试读取全部文件的合并文本。
const fs = require("fs");
const path = require("path");

const IPC_DIR = path.join(__dirname, "..", "..", "src", "main", "ipc");
const ORDER = ["config", "download", "tools", "library", "server", "subscriptions", "system", "index", "event-forwarder", "helpers", "result"];

function ipcSource() {
  const names = fs.readdirSync(IPC_DIR).filter((name) => name.endsWith(".js"));
  names.sort((a, b) => (ORDER.indexOf(a.slice(0, -3)) + 1 || 99) - (ORDER.indexOf(b.slice(0, -3)) + 1 || 99));
  return names.map((name) => fs.readFileSync(path.join(IPC_DIR, name), "utf8")).join("\n");
}

module.exports = { ipcSource, IPC_DIR };