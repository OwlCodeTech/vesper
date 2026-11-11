"use strict";

const { app, BrowserWindow, ipcMain, protocol, net, dialog, shell, session, Tray, Menu, nativeImage, autoUpdater } = require("electron");
const { installProcessSafety } = require("./process-safety");
const { installSingleInstance } = require("./single-instance");
const { runStartup } = require("./startup-guard");
installProcessSafety();
const legacyDataEnv = process.env.STACHER_REVERSE_DATA;
if (process.env.VESPER_DATA || legacyDataEnv) app.setPath("userData", process.env.VESPER_DATA || legacyDataEnv);
const path = require("path");
const os = require("os");
const { ConfigStore } = require("./config-store");
const { VesperDatabase } = require("./database");
const { resolveDataHome } = require("./data-home");
const { SubscriptionStore } = require("./subscriptions");
const { SubscriptionRunner } = require("./subscription-runner");
const { DownloadQueue } = require("./download");
const { DownloadHistoryStore, recordFromTask } = require("./download-history");
const { DiagnosticsService } = require("./diagnostics");
let fileLogger = null;
const { YtDlpExecutor } = require("./ytdlp");
const { BundleService } = require("./bundle-service");
const { BackupService } = require("./backup-service");
const { ClipboardUrlWatcher, renameMediaFile } = require("./system");
const { LibraryRepository } = require("./library-repository");
const { createLocalProtocolHandler, isInside } = require("./local-protocol");
const { openPlayer, openLog } = require("./windows");
const { LocalStorage } = require("./storage");
const { ElectronStoreAdapter } = require("./storage");
const { FFmpegManager, FFmpegCommand } = require("./ffmpeg");
const { YtDlpMetadataService } = require("./ytdlp-service");
const { AppService } = require("./app-service");
const { TrayController } = require("./tray");
const { TrayService } = require("./tray-service");
const { SimulatedDownload } = require("./simulator");
const { InstallService } = require("./installer");
const { SubtitleIndexer } = require("./subtitle-indexer");
const { ThumbnailService } = require("./thumbnail-service");
const { LocalServerService } = require("./server");
const { DeviceStore, PairingService } = require("./pairing");
const { UpdateService } = require("./update-service");
const { isAppInstalled, openFileWithApp } = require("./app-extras");
const { JsonCache } = require("./system");
const fs = require("fs");
const { registerIpc, createEventForwarder } = require("./ipc");
const { buildArgs } = require("./args");
const { AppMenu } = require("./app-menu");
const { installMainProcessFetchGuard, installSessionGuard } = require("./network-guard");

let mainWindow;
const singleInstance = installSingleInstance(app, () => mainWindow);
let database;
let queue;
let config;
let subscriptions;
let server;
let updater;
let clipboard;

let windowCache = null;

function createWindow() {
  const bounds = windowCache || {};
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
    if (!windowCache || !mainWindow || mainWindow.isDestroyed()) return;
    const value = mainWindow.getBounds();
    windowCache.set("x", value.x);
    windowCache.set("y", value.y);
    windowCache.set("width", value.width);
    windowCache.set("height", value.height);
  };
  mainWindow.on("close", persistBounds);
  mainWindow.on("resize", persistBounds);
  mainWindow.on("move", persistBounds);
}

protocol.registerSchemesAsPrivileged([{ scheme: "local", privileges: { secure: true, standard: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);

if (!singleInstance.acquired) app.quit();
if (singleInstance.acquired) runStartup(() => app.whenReady().then(() => {
  // 运行期守住“不连接原作者服务器”的边界：主进程 fetch 与渲染进程请求均被阻断。
  installMainProcessFetchGuard({ onBlocked: (event) => { console.warn("[network-guard] blocked fetch:", event.url); fileLogger?.write("warn", ["network-guard blocked fetch", event]); } });
  try {
    installSessionGuard(session.defaultSession, { onBlocked: (event) => { console.warn("[network-guard] blocked request:", event.url); fileLogger?.write("warn", ["network-guard blocked request", event]); } });
  } catch (error) {
    console.warn("network guard setup failed:", error.message);
    fileLogger?.write("error", ["network guard setup failed", error]);
  }
  const resolvedDataHome = resolveDataHome({ home: os.homedir(), env: process.env });
  const dataDir = resolvedDataHome.dir;
  // local:// 只读应用文档、数据目录、媒体库登记的文件和当前下载任务产生的文件。
  let localLibrary = null;
  const docsDir = path.join(__dirname, "..", "docs");
  protocol.handle("local", createLocalProtocolHandler({
    isAllowed: (filePath) => {
      if (isInside(filePath, docsDir) || isInside(filePath, dataDir)) return true;
      if (localLibrary?.findByFilename(filePath)) return true;
      return (queue?.downloadQueue || []).some((task) => [task.metadata?.filename, task.metadata?.thumbnail].some((value) => value && isInside(filePath, String(value).replace(/^local:\/\//, ""))));
    },
  }));
  const { createLogger } = require("./file-logger");
  fileLogger = createLogger(path.join(dataDir, "logs", "vesper.log"));
  const downloadHistory = new DownloadHistoryStore(path.join(dataDir, "download-history.json"));
  windowCache = new JsonCache(path.join(dataDir, "window-cache.json"));
  const configDir = process.env.VESPER_CONFIG_DIR || process.env.STACHER_CONFIG_DIR || ((process.env.VESPER_DATA || legacyDataEnv) ? app.getPath("userData") : dataDir);
  config = new ConfigStore(configDir);
  database = new VesperDatabase({ dir: path.join(dataDir, "storage") });
  subscriptions = new SubscriptionStore(path.join(dataDir, "subscriptions"), {
    intervalMs: Number(process.env.VESPER_SUBSCRIPTION_INTERVAL_MS || process.env.STACHER_SUBSCRIPTION_INTERVAL_MS || 5 * 60 * 1000),
    onDue: (dueItems) => {
      for (const win of BrowserWindow.getAllWindows()) win.webContents?.send?.("subscriptions:due", dueItems);
    },
  });
  let downloadPowerSaveId;
  let notificationsForDownloads = { enabled: false };
  queue = new DownloadQueue({
    maxConcurrentDownloads: 8,
    historyStore: downloadHistory,
    notify: (title, body) => {
      if (!notificationsForDownloads.enabled) return;
      try {
        const { Notification } = require("electron");
        const notification = new Notification({ title, body });
        notification.on("click", () => mainWindow?.show?.());
        notification.show();
      } catch {}
    },
    setProgressBar: (value) => mainWindow?.setProgressBar?.(value),
    startSleepBlocker: () => {
      try {
        const { powerSaveBlocker } = require("electron");
        if (downloadPowerSaveId === undefined && powerSaveBlocker) downloadPowerSaveId = powerSaveBlocker.start("prevent-display-sleep");
      } catch {}
    },
    stopSleepBlocker: () => {
      try {
        const { powerSaveBlocker } = require("electron");
        if (downloadPowerSaveId !== undefined && powerSaveBlocker) { powerSaveBlocker.stop(downloadPowerSaveId); downloadPowerSaveId = undefined; }
      } catch {}
    },
  });
  const ytdlpPath = process.env.VESPER_YTDLP || process.env.STACHER_YTDLP || path.join(dataDir, process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp");
  const executor = new YtDlpExecutor({ binary: ytdlpPath });
  const fakeExecutor = {
    runCustom: (...args) => executor.runCustom(...args),
    start: (task) => executor.start(task),
  };
  const ffmpeg = new FFmpegManager({ binary: process.env.VESPER_FFMPEG || process.env.STACHER_FFMPEG || path.join(dataDir, process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg") });
  const ytdlp = new YtDlpMetadataService({ binary: ytdlpPath });

  const library = new LibraryRepository(database);
  localLibrary = library;
  const diagnostics = new DiagnosticsService({ app, version: app.getVersion(), dataDir, library, subscriptions, queue, config });
  const thumbnailService = new ThumbnailService({
    library,
    directory: path.join(dataDir, "thumbnails"),
    autoLocalize: () => database.getLibrarySetting("autoLocalizeThumbnails")?.value !== false,
  });
  const subtitleIndexer = new SubtitleIndexer({ database, library, binary: ytdlpPath });
  const shouldAutoImport = (configuration) => {
    try {
      const enabled = database.getLibrarySetting("enableLibrary");
      if (enabled && enabled.value === false) return false;
      const omit = database.getLibrarySetting("omitConfigurationFromLibraryImport");
      if (omit && Array.isArray(omit.value) && omit.value.includes(configuration)) return false;
    } catch {}
    return true;
  };
  const autoImportCompletedDownload = async (task) => {
    const { MediaImporter } = require("./media-importer");
    const { finishDownload } = require("./download-finish");
    const importer = new MediaImporter({
      library,
      ffmpeg,
      FFmpegCommand,
      thumbnailService,
      previewEnabled: () => database.getLibrarySetting("generatePreviews")?.value === true,
      deriveTags: () => database.getLibrarySetting("deriveTagsFromMetadataOnEntry")?.value === true,
    });
    return finishDownload({
      task,
      importer,
      subtitleIndexer,
      shouldAutoImport: (configuration) => shouldAutoImport(configuration),
    });
  };
  queue.addDownload = ((original) => (task) => {
    if (!task.executor) task.executor = fakeExecutor;
    if (!task.onComplete) task.onComplete = autoImportCompletedDownload;
    return original(task);
  })(queue.addDownload.bind(queue));
  const subscriptionRunner = new SubscriptionRunner({
    subscriptions,
    config,
    buildArgs,
    queue,
    executor: fakeExecutor,
    metadataExecutor: ytdlp,
    onError: (error, item) => {
      for (const win of BrowserWindow.getAllWindows()) win.webContents?.send?.("subscriptions:error", { id: item?.id, message: error.message });
    },
    onOutcome: (id, outcome) => {
      for (const win of BrowserWindow.getAllWindows()) win.webContents?.send?.("subscriptions:loaded", subscriptions.all());
    },
  });
  subscriptions.start(async (dueItems) => {
    try {
      for (const win of BrowserWindow.getAllWindows()) win.webContents?.send?.("subscriptions:due", dueItems);
      await subscriptionRunner.runDue(dueItems);
      for (const win of BrowserWindow.getAllWindows()) win.webContents?.send?.("subscriptions:loaded", subscriptions.all());
    } catch (error) {
      console.error("Subscription tick failed", error);
      fileLogger?.write("error", ["subscription tick failed", error]);
    }
  });
  const bundle = new BundleService({
    configStore: config,
    subscriptions,
    urlPatterns: [],
    globalStorage: new Map(),
    appVersion: app.getVersion(),
    homeDir: os.homedir(),
  });
  bundle.urlPatterns = new Proxy([], {
    get(target, property) {
      if (property === "filter" || property === "map" || property === "some" || property === "length" || property === Symbol.iterator) {
        const items = library.getAllURLDetectionPatterns();
        const value = items[property];
        return typeof value === "function" ? value.bind(items) : value;
      }
      if (property === "push") return (item) => { library.saveURLDetectionPattern(item); return library.getAllURLDetectionPatterns().length; };
      return target[property];
    },
  });
  const backup = new BackupService(database, {
    isBusy: () => queue.downloadQueue.some((task) => task.state === "downloading"),
    emitProgress: (state) => BrowserWindow.getAllWindows().forEach((win) => win.webContents?.send?.("dbbackup:progress", state)),
    chooseSave: async (options) => dialog.showSaveDialog(options),
    chooseOpen: async (options) => dialog.showOpenDialog(options),
  });
  clipboard = new ClipboardUrlWatcher({
    readText: () => require("electron").clipboard.readText(),
    clear: () => require("electron").clipboard.clear(),
    onUrl: (url) => mainWindow?.webContents.send("vesper:clipboardText", url),
  });
  const expandHome = (value) => (value === "~" ? os.homedir() : (typeof value === "string" && value.startsWith("~/") ? path.join(os.homedir(), value.slice(2)) : value));
  const system = { renameMediaFile, exists: (filePath) => fs.existsSync(expandHome(filePath)), openFileWithApp: (filePath, appName) => openFileWithApp(filePath, appName, shell) };
  const appService = new AppService({ dialog, shell, app, queue, browserWindows: BrowserWindow, vesperHome: dataDir });
  appService.setNotifications = ((original) => (enabled, primaryWindow) => {
    notificationsForDownloads.enabled = Boolean(enabled);
    return original.call(appService, enabled, primaryWindow);
  })(appService.setNotifications.bind(appService));
  const trayController = new TrayController({
    Tray, Menu, nativeImage, app, browserWindows: BrowserWindow,
    primaryWindow: mainWindow,
    iconPath: path.join(__dirname, "..", "assets", "tray", "stache.ico"),
  });
  const tray = new TrayService({ tray: trayController, app, browserWindows: BrowserWindow, primaryWindow: mainWindow });
  const installer = new InstallService({ home: dataDir });

  const deviceStore = new DeviceStore(path.join(dataDir, "api_devices.json"));
  const pairing = new PairingService({ deviceStore });
  server = new LocalServerService({
    port: Number(process.env.VESPER_SERVER_PORT || process.env.STACHER_SERVER_PORT || 8080),
    deviceStore,
    pairing,
    appVersion: app.getVersion(),
    isLibrarySharingEnabled: () => database.getLibrarySetting("enableLocalSharing")?.value !== false,
    services: { library },
  });
  updater = new UpdateService({
    app,
    autoUpdater,
    isPackaged: app.isPackaged,
    version: app.getVersion(),
    updateUrl: process.env.VESPER_UPDATE_URL || process.env.STACHER_UPDATE_URL || undefined,
    onDownloaded: () => BrowserWindow.getAllWindows().forEach((win) => win.webContents?.send?.("vesper:update_downloaded")),
  });
  // 自更新检查已停用：更新源指向原作者服务器，按需求不再联网检查（quit_and_install 保留为安全空操作路径）
  if ((process.env.VESPER_ENABLE_UPDATES || process.env.STACHER_ENABLE_UPDATES) === "1") updater.init();
  let storage;
  try {
    storage = new ElectronStoreAdapter({ cwd: dataDir, name: "local-storage.lsdb", encryptionKey: "local-storage-key-#$@!#j-d0nt-r34lly-c4r3-4b0ut-th1s" });
  } catch {
    storage = new LocalStorage(require("path").join(dataDir, "local-storage.json"));
  }
  const safeStorageGet = (key) => {
    try {
      const value = storage.getItem(key);
      return value === undefined ? null : value;
    } catch {
      return null;
    }
  };
  registerIpc({ ipcMain, services: { config, database, library, thumbnailService, queue, diagnostics, subscriptions, subscriptionRunner, executor: fakeExecutor, buildArgs, bundle, backup, clipboard, system, storage, ffmpeg, FFmpegManager, ytdlp, FFmpegCommand, app: appService, appService, tray, installer, SimulatedDownload, subtitleIndexer, server, pairing, deviceStore, updater, isAppInstalled, openFileWithApp, openPlayer: (id) => openPlayer(BrowserWindow, id), openLog: (id) => openLog(BrowserWindow, id) }, senderFor: (event) => event.sender });

  const storedAutoClear = safeStorageGet("vesper-auto-clear");
  if (storedAutoClear !== null) queue.setClearFromQueueOnComplete?.(storedAutoClear === "1" || storedAutoClear === "true");
  const appMenu = new AppMenu({ Menu, clearFromQueueOnComplete: storedAutoClear === "1" || storedAutoClear === "true", currentLanguage: safeStorageGet("vesper-ui-language") || "en" });
  createWindow();
  appMenu.build(mainWindow);
  createEventForwarder((channel, ...args) => {
    for (const win of BrowserWindow.getAllWindows()) {
      try { if (!win.isDestroyed()) win.webContents.send(channel, ...args); } catch {}
    }
  }, queue, {
    setTrayIcon: (downloading) => tray.setTrayIcon?.(downloading),
    onTaskUpdate: (task) => {
      if (!downloadHistory || task?.metadata?.is_cleared) return;
      if (["complete", "error", "canceled", "paused", "ready"].includes(task.state)) downloadHistory.upsert(recordFromTask(task));
    },
  });
  app.on("activate", () => {
    if (!BrowserWindow.getAllWindows().length) createWindow();
  });
}), { dialog, logger: fileLogger, quit: () => app.quit() });

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

module.exports = {
  get mainWindow() { return mainWindow; },
  get database() { return database; },
  get queue() { return queue; },
  get config() { return config; },
  get subscriptions() { return subscriptions; },
};

app.on("before-quit", () => {
  try { queue?.markInterrupted(); } catch (error) { console.error("download history mark failed:", error); }
  try { subscriptions?.stop(); } catch (error) { console.error("subscriptions stop failed:", error); }
  try { queue?.stopManager(); } catch (error) { console.error("queue stop failed:", error); }
  try { if (server?.stop) server.stop().catch(() => {}); } catch (error) { console.error("server stop failed:", error); }
  try { updater?.stop(); } catch (error) { console.error("updater stop failed:", error); }
  try { clipboard?.stop(); } catch (error) { console.error("clipboard stop failed:", error); }
  try { database?.close(); } catch (error) { console.error("database close failed:", error); fileLogger?.write("error", ["database close failed", error]); }
  try { fileLogger?.write("info", ["logger stopped"]); } catch {}
  try { fileLogger?.close?.(); } catch {}
});
