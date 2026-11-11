"use strict";

// 组装根：创建全部服务并注册 IPC。index.js 只负责应用生命周期。
const path = require("path");
const os = require("os");
const fs = require("fs");
const { ConfigStore } = require("../config-store");
const { VesperDatabase } = require("../database");
const { SubscriptionStore } = require("../subscriptions");
const { SubscriptionRunner } = require("../subscription-runner");
const { DownloadQueue } = require("../download");
const { DownloadHistoryStore, recordFromTask } = require("../download-history");
const { DiagnosticsService } = require("../diagnostics");
const { YtDlpExecutor } = require("../ytdlp");
const { BundleService, createUrlPatternList } = require("../bundle-service");
const { BackupService } = require("../backup-service");
const { ClipboardUrlWatcher, renameMediaFile, JsonCache } = require("../system");
const { LibraryRepository } = require("../library-repository");
const { createLocalProtocolHandler, isInside } = require("../local-protocol");
const { openPlayer, openLog } = require("../windows");
const { LocalStorage, ElectronStoreAdapter } = require("../storage");
const { FFmpegManager, FFmpegCommand } = require("../ffmpeg");
const { YtDlpMetadataService } = require("../ytdlp-service");
const { AppService } = require("../app-service");
const { TrayController } = require("../tray");
const { TrayService } = require("../tray-service");
const { SimulatedDownload } = require("../simulator");
const { InstallService } = require("../installer");
const { SubtitleIndexer } = require("../subtitle-indexer");
const { ThumbnailService } = require("../thumbnail-service");
const { LocalServerService } = require("../server");
const { DeviceStore, PairingService } = require("../pairing");
const { UpdateService } = require("../update-service");
const { isAppInstalled, openFileWithApp } = require("../app-extras");
const { registerIpc, createEventForwarder } = require("../ipc");
const { buildArgs } = require("../args");
const { createLogger } = require("../file-logger");

const env = (name, fallback) => process.env["VESPER_" + name] || process.env["STACHER_" + name] || fallback;

// electron：{ app, BrowserWindow, ipcMain, protocol, dialog, shell, Tray, Menu, nativeImage, autoUpdater, Notification, powerSaveBlocker, clipboard }
function createServices({ electron, dataDir, customDataDir = false, getMainWindow = () => null }) {
  const { app, BrowserWindow, ipcMain, protocol, dialog, shell } = electron;
  const broadcast = (channel, ...args) => {
    for (const win of BrowserWindow.getAllWindows()) {
      try { if (!win.isDestroyed?.()) win.webContents?.send?.(channel, ...args); } catch {}
    }
  };
  const logger = createLogger(path.join(dataDir, "logs", "vesper.log"));
  const logError = (label, error) => { console.error(label, error); logger?.write("error", [label, error]); };

  // local:// 只读应用文档、数据目录、媒体库登记的文件和当前下载任务产生的文件。
  let library = null;
  let queue = null;
  const docsDir = path.join(__dirname, "..", "..", "docs");
  protocol.handle("local", createLocalProtocolHandler({
    isAllowed: (filePath) => {
      if (isInside(filePath, docsDir) || isInside(filePath, dataDir)) return true;
      if (library?.findByFilename(filePath)) return true;
      return (queue?.downloadQueue || []).some((task) => [task.metadata?.filename, task.metadata?.thumbnail].some((value) => value && isInside(filePath, String(value).replace(/^local:\/\//, ""))));
    },
  }));

  const downloadHistory = new DownloadHistoryStore(path.join(dataDir, "download-history.json"), { debounceMs: 1000 });
  const windowCache = new JsonCache(path.join(dataDir, "window-cache.json"));
  const config = new ConfigStore(env("CONFIG_DIR") || (customDataDir ? app.getPath("userData") : dataDir));
  const database = new VesperDatabase({ dir: path.join(dataDir, "storage") });
  const subscriptions = new SubscriptionStore(path.join(dataDir, "subscriptions"), {
    intervalMs: Number(env("SUBSCRIPTION_INTERVAL_MS", 5 * 60 * 1000)),
    onError: (error) => logError("subscription check failed", error),
  });

  let powerSaveId;
  const notifications = { enabled: false };
  queue = new DownloadQueue({
    maxConcurrentDownloads: 3,
    historyStore: downloadHistory,
    notify: (title, body) => {
      if (!notifications.enabled || !electron.Notification) return;
      try {
        const notification = new electron.Notification({ title, body });
        notification.on("click", () => getMainWindow()?.show?.());
        notification.show();
      } catch {}
    },
    setProgressBar: (value) => getMainWindow()?.setProgressBar?.(value),
    startSleepBlocker: () => {
      try { if (powerSaveId === undefined && electron.powerSaveBlocker) powerSaveId = electron.powerSaveBlocker.start("prevent-display-sleep"); } catch {}
    },
    stopSleepBlocker: () => {
      try { if (powerSaveId !== undefined && electron.powerSaveBlocker) { electron.powerSaveBlocker.stop(powerSaveId); powerSaveId = undefined; } } catch {}
    },
  });

  const ytdlpPath = env("YTDLP") || path.join(dataDir, process.platform === "win32" ? "yt-dlp.exe" : "yt-dlp");
  const ytdlpExecutor = new YtDlpExecutor({ binary: ytdlpPath });
  const executor = { runCustom: (...args) => ytdlpExecutor.runCustom(...args), start: (task) => ytdlpExecutor.start(task) };
  const ffmpeg = new FFmpegManager({ binary: env("FFMPEG") || path.join(dataDir, process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg") });
  const ytdlp = new YtDlpMetadataService({ binary: ytdlpPath });

  library = new LibraryRepository(database);
  const librarySetting = (key) => database.getLibrarySetting(key)?.value;
  const diagnostics = new DiagnosticsService({ app, version: app.getVersion(), dataDir, library, subscriptions, queue, config });
  const thumbnailService = new ThumbnailService({ library, directory: path.join(dataDir, "thumbnails"), autoLocalize: () => librarySetting("autoLocalizeThumbnails") !== false });
  const subtitleIndexer = new SubtitleIndexer({ database, library, binary: ytdlpPath });
  const shouldAutoImport = (configuration) => {
    try {
      if (librarySetting("enableLibrary") === false) return false;
      const omit = librarySetting("omitConfigurationFromLibraryImport");
      if (Array.isArray(omit) && omit.includes(configuration)) return false;
    } catch {}
    return true;
  };
  const autoImportCompletedDownload = async (task) => {
    const { MediaImporter } = require("../media-importer");
    const { finishDownload } = require("../download-finish");
    const importer = new MediaImporter({
      library, ffmpeg, FFmpegCommand, thumbnailService,
      previewEnabled: () => librarySetting("generatePreviews") === true,
      deriveTags: () => librarySetting("deriveTagsFromMetadataOnEntry") === true,
    });
    return finishDownload({ task, importer, subtitleIndexer, shouldAutoImport });
  };
  queue.setTaskDefaults({ executor, onComplete: autoImportCompletedDownload });

  const subscriptionRunner = new SubscriptionRunner({
    subscriptions, config, buildArgs, queue, executor, metadataExecutor: ytdlp,
    onError: (error, item) => broadcast("subscriptions:error", { id: item?.id, message: error.message }),
    onOutcome: () => broadcast("subscriptions:loaded", subscriptions.all()),
  });
  subscriptions.start(async (dueItems) => {
    try {
      broadcast("subscriptions:due", dueItems);
      await subscriptionRunner.runDue(dueItems);
      broadcast("subscriptions:loaded", subscriptions.all());
    } catch (error) {
      logError("subscription tick failed", error);
    }
  });

  const bundle = new BundleService({ configStore: config, subscriptions, urlPatterns: [], globalStorage: new Map(), appVersion: app.getVersion(), homeDir: os.homedir() });
  bundle.urlPatterns = createUrlPatternList(library);
  const backup = new BackupService(database, {
    isBusy: () => queue.downloadQueue.some((task) => task.state === "downloading"),
    emitProgress: (state) => broadcast("dbbackup:progress", state),
    chooseSave: async (options) => dialog.showSaveDialog(options),
    chooseOpen: async (options) => dialog.showOpenDialog(options),
  });
  const clipboard = new ClipboardUrlWatcher({
    readText: () => electron.clipboard.readText(),
    clear: () => electron.clipboard.clear(),
    onUrl: (url) => getMainWindow()?.webContents.send("vesper:clipboardText", url),
  });
  const expandHome = (value) => (value === "~" ? os.homedir() : (typeof value === "string" && value.startsWith("~/") ? path.join(os.homedir(), value.slice(2)) : value));
  const system = { renameMediaFile, exists: (filePath) => fs.existsSync(expandHome(filePath)), openFileWithApp: (filePath, appName) => openFileWithApp(filePath, appName, shell) };
  const appService = new AppService({ dialog, shell, app, queue, browserWindows: BrowserWindow, vesperHome: dataDir, onNotificationsChange: (enabled) => { notifications.enabled = enabled; } });
  // 托盘在主窗口创建前构造，所以主窗口用 getter 取当前值。
  const trayController = new TrayController({
    Tray: electron.Tray, Menu: electron.Menu, nativeImage: electron.nativeImage, app, browserWindows: BrowserWindow, getPrimaryWindow: getMainWindow,
    iconPath: path.join(__dirname, "..", "..", "assets", "tray", "stache.ico"),
  });
  const tray = new TrayService({ tray: trayController, app, browserWindows: BrowserWindow });
  const installer = new InstallService({ home: dataDir });

  const deviceStore = new DeviceStore(path.join(dataDir, "api_devices.json"));
  const pairing = new PairingService({ deviceStore });
  const server = new LocalServerService({
    port: Number(env("SERVER_PORT", 8080)),
    deviceStore,
    pairing,
    appVersion: app.getVersion(),
    isLibrarySharingEnabled: () => librarySetting("enableLocalSharing") !== false,
    services: { library },
  });
  const updater = new UpdateService({
    app, autoUpdater: electron.autoUpdater, isPackaged: app.isPackaged, version: app.getVersion(),
    updateUrl: env("UPDATE_URL") || undefined,
    onDownloaded: () => broadcast("vesper:update_downloaded"),
  });
  // 自更新默认停用，只有显式设置环境变量时才初始化。
  if (env("ENABLE_UPDATES") === "1") updater.init();

  let storage;
  try {
    // 注意：electron-store 的 encryptionKey 只是混淆，不提供保密性，这里不要存放凭据（SEC-5）。
    storage = new ElectronStoreAdapter({ cwd: dataDir, name: "local-storage.lsdb", encryptionKey: "local-storage-key-#$@!#j-d0nt-r34lly-c4r3-4b0ut-th1s" });
  } catch {
    storage = new LocalStorage(path.join(dataDir, "local-storage.json"));
  }
  const storageGet = (key) => {
    try { const value = storage.getItem(key); return value === undefined ? null : value; } catch { return null; }
  };

  registerIpc({
    ipcMain,
    services: {
      config, database, library, thumbnailService, queue, diagnostics, subscriptions, subscriptionRunner, executor, buildArgs, bundle, backup,
      clipboard, system, storage, ffmpeg, FFmpegManager, ytdlp, FFmpegCommand, app: appService, appService, tray, installer, SimulatedDownload,
      subtitleIndexer, server, pairing, deviceStore, updater, isAppInstalled, openFileWithApp,
      openPlayer: (id) => openPlayer(BrowserWindow, id), openLog: (id) => openLog(BrowserWindow, id),
    },
    senderFor: (event) => event.sender,
  });

  const autoClear = storageGet("vesper-auto-clear");
  if (autoClear !== null) queue.setClearFromQueueOnComplete?.(autoClear === "1" || autoClear === "true");

  // 主窗口创建后调用：把队列事件转发给所有窗口，并同步托盘和下载历史。
  const startEventForwarding = () => createEventForwarder(broadcast, queue, {
    setTrayIcon: (downloading) => tray.setTrayIcon?.(downloading),
    onTaskUpdate: (task) => {
      if (task?.metadata?.is_cleared) return;
      if (["complete", "error", "canceled", "paused", "ready"].includes(task.state)) downloadHistory.upsert(recordFromTask(task));
    },
  });

  // 退出时按顺序停止；每一步独立捕获异常，避免一个失败影响后续清理。
  const shutdown = () => {
    const step = (label, fn) => { try { fn(); } catch (error) { console.error(label + " failed:", error); logger?.write("error", [label + " failed", error]); } };
    step("download history mark", () => queue.markInterrupted());
    step("download history flush", () => queue.historyStore?.flush?.());
    step("subscriptions stop", () => subscriptions.stop());
    step("queue stop", () => queue.stopManager());
    step("server stop", () => { if (server?.stop) server.stop().catch(() => {}); });
    step("updater stop", () => updater.stop());
    step("clipboard stop", () => clipboard.stop());
    step("database close", () => database.close());
  };

  return {
    logger, windowCache, config, database, queue, subscriptions, server, updater, clipboard, library, tray,
    autoClear: autoClear === "1" || autoClear === "true",
    uiLanguage: storageGet("vesper-ui-language") || "en",
    startEventForwarding, shutdown,
  };
}

module.exports = { createServices };