#!/usr/bin/env node
"use strict";
// 通过 Chrome DevTools Protocol 在运行中的页面上执行一段 JS（用于界面冒烟验证）。
const WebSocket = require(require("path").join(__dirname, "..", "app", "node_modules", "ws"));
const [port, expression] = process.argv.slice(2);
(async () => {
  const targets = await (await fetch("http://127.0.0.1:" + port + "/json/list")).json();
  const match = process.env.CDP_MATCH;
  const pages = targets.filter((t) => t.type === "page");
  const page = match ? pages.find((t) => t.url.includes(match)) : pages[0];
  if (!page) throw new Error("No matching page target");
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  socket.on("message", (raw) => {
    const message = JSON.parse(raw);
    if (message.id && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); }
  });
  await new Promise((resolve, reject) => { socket.on("open", resolve); socket.on("error", reject); });
  const call = (method, params) => new Promise((resolve) => { const next = ++id; pending.set(next, resolve); socket.send(JSON.stringify({ id: next, method, params })); });
  const result = await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  console.log(JSON.stringify(result.result?.result?.value ?? result.result?.exceptionDetails ?? result, null, 2));
  socket.close();
})();
