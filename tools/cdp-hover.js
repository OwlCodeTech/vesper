#!/usr/bin/env node
"use strict";
// 鼠标移动到页面坐标并保持，用于采集 hover 状态截图。
const path = require("path");
const WebSocket = require(path.join(__dirname, "..", "app", "node_modules", "ws"));
const [port, x, y] = process.argv.slice(2);
(async () => {
  const targets = await (await fetch("http://127.0.0.1:" + port + "/json/list")).json();
  const pages = targets.filter((target) => target.type === "page");
  const page = pages.find((target) => !target.url.includes("page=")) || pages[pages.length - 1];
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const pending = new Map();
  socket.on("message", (raw) => { const m = JSON.parse(raw); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
  await new Promise((resolve, reject) => { socket.on("open", resolve); socket.on("error", reject); });
  const call = (method, params) => new Promise((resolve) => { const n = ++id; pending.set(n, resolve); socket.send(JSON.stringify({ id: n, method, params })); });
  await call("Input.dispatchMouseEvent", { type: "mouseMoved", x: Number(x), y: Number(y), button: "none" });
  await new Promise((resolve) => setTimeout(resolve, 250));
  socket.close();
})();
