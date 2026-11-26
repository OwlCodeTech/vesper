#!/usr/bin/env node
"use strict";

// 发布门禁：直接启动打包版 Vesper，通过 CDP 验证界面、设置、媒体库与数据库。
const fs = require("fs");
const os = require("os");
const path = require("path");
const net = require("net");
const { spawn, spawnSync } = require("child_process");
const WebSocket = require(path.join(__dirname, "..", "app", "node_modules", "ws"));

const ROOT = path.resolve(__dirname, "..");
const APP = path.join(ROOT, "app");
const EXE = path.resolve(process.argv[2] || path.join(APP, "dist", "win-unpacked", "Vesper.exe"));
const OUTPUT = path.resolve(process.argv[3] || path.join(ROOT, "reports", "packaged-smoke.json"));
const packagedRenderer = /\/resources\/app\.asar\/src\/renderer\/index\.html$/i;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

async function waitForPage(port, timeoutMs = 25000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    try {
      const response = await fetch("http://127.0.0.1:" + port + "/json/list");
      if (response.ok) {
        const targets = await response.json();
        const page = targets.find((target) => target.type === "page" && packagedRenderer.test(target.url));
        if (page && page.webSocketDebuggerUrl) return page;
      }
    } catch (error) { lastError = error; }
    await sleep(300);
  }
  throw new Error("Packaged app did not expose a renderer target" + (lastError ? ": " + lastError.message : ""));
}

async function evaluate(port, expression) {
  const page = await waitForPage(port);
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  socket.on("message", (raw) => {
    const message = JSON.parse(raw);
    if (message.id && pending.has(message.id)) { pending.get(message.id)(message); pending.delete(message.id); }
  });
  await new Promise((resolve, reject) => { socket.on("open", resolve); socket.on("error", reject); });
  const call = (method, params = {}) => new Promise((resolve) => {
    const next = ++id;
    pending.set(next, resolve);
    socket.send(JSON.stringify({ id: next, method, params }));
  });
  const result = await call("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  socket.close();
  if (result.result && result.result.exceptionDetails) throw new Error("Renderer evaluation failed: " + JSON.stringify(result.result.exceptionDetails));
  if (result.result && result.result.result && result.result.result.subtype === "error") throw new Error(result.result.result.description || "Renderer returned an error");
  return result.result && result.result.result ? result.result.result.value : undefined;
}

function terminateTree(pid) {
  if (!pid) return;
  try { spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }); } catch {}
}

(async () => {
  const startedAt = Date.now();
  const checks = [];
  const check = (name, ok, detail) => checks.push({ name, ok: Boolean(ok), detail });
  if (!fs.existsSync(EXE)) throw new Error("Packaged executable is missing: " + EXE);
  const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "vesper-packaged-smoke-"));
  const port = await freePort();
  const child = spawn(EXE, ["--remote-debugging-port=" + port, "--no-sandbox"], { cwd: path.dirname(EXE), env: { ...process.env, VESPER_DATA: tempDataDir }, windowsHide: true, stdio: "ignore" });
  try {
    await waitForPage(port);
    const expression = [
      "window.__vesperSmoke = (async () => {",
      "  const settings = await window.API.getAllLibrarySettings();",
      "  const before = await window.API.getLibrarySettingValue('generatePreviews', false);",
      "  await window.API.saveLibrarySetting('generatePreviews', true);",
      "  const after = await window.API.getLibrarySettingValue('generatePreviews', false);",
      "  await window.API.saveLibrarySetting('generatePreviews', before);",
      "  const grouped = await window.API.getLibraryGrouped(null, 'uploader', 1, 20, '', [], [], 'createdAt', 'DESC', { favorite: false, missing: false, source: null });",
      "  const libraryButton = document.querySelector('#main-nav button[data-view=library]');",
      "  if (libraryButton) libraryButton.click();",
      "  await new Promise((resolve) => setTimeout(resolve, 500));",
      "  if (document.querySelector('.view.active')?.id !== 'library' && typeof showView === 'function') showView('library');",
      "  await new Promise((resolve) => setTimeout(resolve, 900));",
      "  const active = document.querySelector('.view.active');",
      "  const started = await window.API.runServerTool('start_server', 0);",
      "  const mobilePort = started && started.success ? (typeof started.data === 'number' ? started.data : started.data.port) : null;",
      "  return { title: document.title, packagedPath: location.pathname, activeView: active ? active.id : '', settingsCount: Array.isArray(settings) ? settings.length : 0, settingRoundTrip: after === true, groupedTotal: Number(grouped && grouped.total_items !== undefined ? grouped.total_items : -1), appApi: typeof window.API === 'object', mobilePort, serverError: started?.error };",
      "})();",
      "window.__vesperSmoke"
    ].join("\n");
    const result = await evaluate(port, expression);
    let mobile = { ok: false, error: result?.serverError || "server did not start" };
    if (result?.mobilePort) {
      const base = "http://127.0.0.1:" + result.mobilePort;
      try {
        const [metaResponse, htmlResponse] = await Promise.all([
          fetch(base + "/api/v1/meta", { signal: AbortSignal.timeout(5000) }),
          fetch(base + "/", { signal: AbortSignal.timeout(5000) }),
        ]);
        const [meta, html] = await Promise.all([metaResponse.json(), htmlResponse.text()]);
        const product = meta.data?.product;
        mobile = { ok: metaResponse.ok && htmlResponse.ok && product === "Vesper" && html.includes("playerQueueBar") && html.includes("/queue"), status: metaResponse.status, product };
      } finally {
        await evaluate(port, "window.API.runServerTool('stop_server', {})");
      }
    }
    const dbDir = path.join(tempDataDir, "storage");
    const dbFiles = fs.existsSync(dbDir) ? fs.readdirSync(dbDir) : [];
    check("executable-exists", true, path.relative(ROOT, EXE));
    check("renderer-title", result && result.title === "Vesper", result && result.title);
    check("packaged-renderer-path", result && packagedRenderer.test(result.packagedPath), result && result.packagedPath);
    check("media-library-view", result && result.activeView === "library", result && result.activeView);
    check("settings-query-returns-data", result && result.settingsCount >= 18, result && result.settingsCount);
    check("setting-round-trip", result && result.settingRoundTrip === true, result && result.settingRoundTrip);
    check("grouped-query-returns-data", result && result.groupedTotal >= 0, result && result.groupedTotal);
    check("database-created", dbFiles.some((name) => name === "vesper.db" || name === "vesper.db-wal" || name === "vesper.db-shm"), dbFiles);
    check("preload-api", result && result.appApi === true, result && result.appApi);
    check("mobile-server-and-queue-ui", mobile.ok, mobile);
    const ok = checks.every((item) => item.ok);
    const report = { ok, generatedAt: new Date().toISOString(), exe: path.relative(ROOT, EXE), durationMs: Date.now() - startedAt, checks };
    fs.mkdirSync(path.dirname(OUTPUT), { recursive: true });
    fs.writeFileSync(OUTPUT, JSON.stringify(report, null, 2) + "\n");
    console.log(JSON.stringify(report, null, 2));
    if (!ok) process.exitCode = 1;
  } finally {
    terminateTree(child.pid);
    try { child.kill(); } catch {}
    const safeTemp = path.resolve(tempDataDir).startsWith(path.resolve(os.tmpdir()) + path.sep);
    if (safeTemp) { try { fs.rmSync(tempDataDir, { recursive: true, force: true }); } catch {} }
  }
})().catch((error) => {
  try { fs.mkdirSync(path.dirname(OUTPUT), { recursive: true }); fs.writeFileSync(OUTPUT, JSON.stringify({ ok: false, generatedAt: new Date().toISOString(), error: error.message }, null, 2) + "\n"); } catch {}
  console.error(error.stack || error.message || error);
  process.exitCode = 1;
});




