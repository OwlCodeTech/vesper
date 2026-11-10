#!/usr/bin/env node
"use strict";
// 通过 Chrome DevTools Protocol 截取真实渲染画面（不依赖桌面截图通道）。
const fs = require("fs");
const path = require("path");
const WebSocket = require(path.join(__dirname, "..", "app", "node_modules", "ws"));

const [port, output, expression = "null"] = process.argv.slice(2);
(async () => {
  const targets = await (await fetch("http://127.0.0.1:" + port + "/json/list")).json();
  const match = process.env.SHOT_MATCH;
  const pages = targets.filter((target) => target.type === "page");
  const page = match
    ? pages.find((target) => target.url.includes(match))
    : pages.find((target) => !target.url.includes("page=")) || pages[pages.length - 1];
  if (!page) throw new Error("No matching page target on port " + port);
  if (!page) throw new Error("No page target on port " + port);
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  socket.on("message", (raw) => {
    const message = JSON.parse(raw);
    if (message.id && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); }
  });
  await new Promise((resolve, reject) => { socket.on("open", resolve); socket.on("error", reject); });
  const call = (method, params = {}) => new Promise((resolve) => { const next = ++id; pending.set(next, resolve); socket.send(JSON.stringify({ id: next, method, params })); });
  if (expression && expression !== "null") {
    await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    await new Promise((resolve) => setTimeout(resolve, Number(process.env.SHOT_WAIT || 500)));
  }
  const metrics = await call("Page.getLayoutMetrics");
  const css = metrics.result?.cssVisualViewport || metrics.result?.cssLayoutViewport || { clientWidth: 1280, clientHeight: 800 };
  const width = css.clientWidth || css.width || 1280;
  const height = css.clientHeight || css.height || 800;
  const shot = await call("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: false,
    clip: { x: 0, y: 0, width: Math.ceil(width), height: Math.ceil(height), scale: 1 },
  });
  const data = shot.result?.data;
  if (!data) throw new Error("Screenshot failed: " + JSON.stringify(shot).slice(0, 300));
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, Buffer.from(data, "base64"));
  console.log(output + " " + fs.statSync(output).size + " bytes");
  socket.close();
})();
