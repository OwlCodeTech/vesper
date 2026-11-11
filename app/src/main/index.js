"use strict";

const electron = require("electron");
const { app, BrowserWindow, protocol, dialog, shell, session, Menu } = electron;
const { installProcessSafety } = require("./process-safety");
const { installSingleInstance } = require("./single-instance");
const { runStartup } = require("./startup-guard");
const path = require("path");
const os = require("os");
const { resolveDataHome } = require("./data-home");
const { AppMenu } = require("./app-menu");
const { installMainProcessFetchGuard, installSessionGuard, isBlockedUrl } = require("./network-guard");
const { installWindowGuard } = require("./window-guard");
const { createServices } = require("./bootstrap/services");

installProcessSafety();
const legacyDataEnv = process.env.STACHER_REVERSE_DATA;
const customDataDir = Boolean(process.env.VESPER_DATA || legacyDataEnv);
if (customDataDir) app.setPath("userData", process.env.VESPER_DATA || legacyDataEnv);

let mainWindow;
let services = null;
let fileLogger = null;
const singleInstance = installSingleInstance(app, () => mainWindow);

function createWindow() {
  const bounds = services?.windowCache || {};
  mainWindow = new BrowserWindow({
    x: bounds.get?.("x", undefined),
    y: bounds.get?.("y", undefined),
    width: bounds.get?.("width", 1180),
    height: bounds.get?.("height", 760),
    minWidth: 900,
    minHeight: 600,
    autoHideMenuBar: true,
    frame: false,
    roundedCorners: true,
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "hidden",
    backgroundColor: "#0f1115",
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
  const persistBounds = () => {
    const cache = services?.windowCache;
    if (!cache || !mainWindow || mainWindow.isDestroyed()) return;
    const value = mainWindow.getBounds();
    for (const key of ["x", "y", "width", "height"]) cache.set(key, value[key]);
  };
  for (const name of ["close", "resize", "move"]) mainWindow.on(name, persistBounds);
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
  try { services?.shutdown(); } catch (error) { console.error("shutdown failed:", error); }
  try { fileLogger?.write("info", ["logger stopped"]); } catch {}
  try { fileLogger?.close?.(); } catch {}
});