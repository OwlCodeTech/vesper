"use strict";

const electron = require("electron");
const { app, BrowserWindow, protocol, dialog, shell, session, Menu } = electron;
const { installProcessSafety } = require("./platform/process-safety");
const { installSingleInstance } = require("./platform/single-instance");
const { runStartup } = require("./platform/startup-guard");
const path = require("path");
const os = require("os");
const { resolveDataHome } = require("./storage/data-home");
const { readDataDirEnv } = require("./env");
const { AppMenu } = require("./platform/app-menu");
const { installMainProcessFetchGuard, installSessionGuard, isBlockedUrl } = require("./platform/network-guard");
const { installWindowGuard } = require("./platform/window-guard");
const { createServices } = require("./bootstrap/services");
const startupOriginMs = Date.now();
const logStartup = (phase) => fileLogger?.write("info", ["startup:" + phase, { elapsedMs: Date.now() - startupOriginMs }]);

installProcessSafety();
const customDataValue = readDataDirEnv();
const customDataDir = Boolean(customDataValue);
if (customDataDir) app.setPath("userData", customDataValue);

let mainWindow;
let services = null;
let fileLogger = null;
let isQuitting = false;
const singleInstance = installSingleInstance(app, () => mainWindow);

function createWindow() {
  const bounds = services?.windowCache || {};
  const useWinOverlay = process.platform === "win32";
  mainWindow = new BrowserWindow({
    x: bounds.get?.("x", undefined),
    y: bounds.get?.("y", undefined),
    width: bounds.get?.("width", 1180),
    height: bounds.get?.("height", 760),
    minWidth: 900,
    minHeight: 600,
    autoHideMenuBar: true,
    frame: useWinOverlay ? true : false,
    roundedCorners: true,
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "hidden",
    ...(useWinOverlay ? { titleBarOverlay: { color: "#FFFFFF", symbolColor: "#172033", height: 40 } } : {}),
    backgroundColor: "#F6F7F9",
    title: "Vesper",
    icon: path.join(__dirname, "..", "assets", "app-icon.ico"),
    webPreferences: {
      preload: path.join(__dirname, "..", "preload", "index.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  mainWindow.loadFile(path.join(__dirname, "..", "renderer", "index.html"));
  mainWindow.once("ready-to-show", () => {
    logStartup("ready-to-show");
    services?.startDeferredServices?.();
  });
  mainWindow.webContents.once("did-finish-load", () => logStartup("first-screen"));
  const persistBounds = () => {
    const cache = services?.windowCache;
    if (!cache || !mainWindow || mainWindow.isDestroyed()) return;
    const value = mainWindow.getBounds();
    for (const key of ["x", "y", "width", "height"]) cache.set(key, value[key]);
  };
  for (const name of ["resize", "move"]) mainWindow.on(name, persistBounds);
  mainWindow.on("close", (event) => { persistBounds(); if (!isQuitting && services?.shouldCloseToTray?.()) { event.preventDefault(); try { services.tray?.create?.(); services.tray?.minToTray?.(); } catch {} } });
}

protocol.registerSchemesAsPrivileged([{ scheme: "local", privileges: { secure: true, standard: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);

if (!singleInstance.acquired) app.quit();
installWindowGuard(app, { openExternal: (url) => { if (!isBlockedUrl(url)) return shell.openExternal(url); } });

if (singleInstance.acquired) runStartup(() => app.whenReady().then(() => {
  // 运行期守住“不连接原作者服务器”的边界：主进程 fetch 与渲染进程请求均被阻断。
  installMainProcessFetchGuard({ onBlocked: (event) => { console.warn("[network-guard] blocked fetch:", event.url); fileLogger?.write("warn", ["network-guard blocked fetch", event]); } });
  try {
    installSessionGuard(session.defaultSession, { onBlocked: (event) => { console.warn("[network-guard] blocked request:", event.url); fileLogger?.write("warn", ["network-guard blocked request", event]); } });
  } catch (error) {
    console.warn("network guard setup failed:", error.message);
  }
  const dataDir = resolveDataHome({ home: os.homedir(), env: process.env }).dir;
  services = createServices({ electron, dataDir, customDataDir, getMainWindow: () => mainWindow });
  fileLogger = services.logger;
  logStartup("app-ready");
  const appMenu = new AppMenu({ Menu, clearFromQueueOnComplete: services.autoClear, currentLanguage: services.uiLanguage });
  createWindow();
  appMenu.build(mainWindow);
  services.startEventForwarding();
  app.on("activate", () => {
    if (!BrowserWindow.getAllWindows().length) createWindow();
  });
}), { dialog, logger: { write: (...args) => fileLogger?.write(...args) }, quit: () => app.quit() });

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

module.exports = {
  get mainWindow() { return mainWindow; },
  get database() { return services?.database; },
  get queue() { return services?.queue; },
  get config() { return services?.config; },
  get subscriptions() { return services?.subscriptions; },
};

app.on("before-quit", () => {
  isQuitting = true;
  try { services?.shutdown(); } catch (error) { console.error("shutdown failed:", error); }
  try { fileLogger?.write("info", ["logger stopped"]); fileLogger?.close?.(); } catch {}
});
