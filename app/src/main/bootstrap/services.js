"use strict";

// 组装根：创建全部服务并注册 IPC。index.js 只负责应用生命周期。
const path = require("path");
const os = require("os");
const fs = require("fs");
const { ConfigStore } = require("../config/config-store");
const { VesperDatabase } = require("../library/database");
const { SubscriptionStore } = require("../subscriptions/subscriptions");
const { SubscriptionRunner } = require("../subscriptions/subscription-runner");
const { DownloadQueue } = require("../download/download");
const { DownloadHistoryStore, recordFromTask } = require("../download/download-history");
const { DiagnosticsService } = require("../diagnostics/diagnostics");
const { YtDlpExecutor } = require("../download/ytdlp");
const { BundleService, createUrlPatternList } = require("../config/bundle-service");
const { BackupService } = require("../storage/backup-service");
const { ClipboardUrlWatcher, renameMediaFile, JsonCache } = require("../platform/system");
const { LibraryRepository } = require("../library/library-repository");
const { createLocalProtocolHandler, isInside } = require("../platform/local-protocol");
const { openPlayer, openLog } = require("../platform/windows");
const { LocalStorage, ElectronStoreAdapter } = require("../storage/storage");
const { FFmpegManager, FFmpegCommand } = require("../media/ffmpeg");
const { SubtitleJobs, SubtitleProcessor } = require("../media/subtitle-jobs");
const { YtDlpMetadataService } = require("../download/ytdlp-service");
const { AppService } = require("../platform/app-service");
const { TrayController } = require("../platform/tray");
const { TrayService } = require("../platform/tray-service");
const { SimulatedDownload } = require("../diagnostics/simulator");
const { InstallService } = require("../platform/installer");
const { SubtitleIndexer } = require("../library/subtitle-indexer");
const { ThumbnailService } = require("../library/thumbnail-service");
const { LocalServerService } = require("../server/server");
const { DeviceStore, PairingService } = require("../server/pairing");
const { UpdateService } = require("../platform/update-service");
const { isAppInstalled, openFileWithApp } = require("../platform/app-extras");
const { registerIpc, createEventForwarder } = require("../ipc");
const { buildArgs } = require("../download/args");
const { createLogger } = require("../diagnostics/file-logger");
const { readEnv } = require("../env");

const env = readEnv;

function parseStoredBool(raw, fallback = false) {
  if (raw === null || raw === undefined || raw === "") return fallback;
  if (typeof raw === "boolean") return raw;
  const normalized = String(raw).trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) return true;
  if (["0", "false", "no", "off"].includes(normalized)) return false;
  return fallback;
}

function parseStoredConcurrency(raw, fallback = 3) {
  if (raw === null || raw === undefined || String(raw).trim() === "") return fallback;
  const num = Number(raw);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(1, Math.min(10, Math.round(num)));
}

function restoreSystemPreferences({ storageGet, queue, appService, clipboard, powerSave }) {
  const maxConcurrent = parseStoredConcurrency(storageGet("vesper-max-concurrent"), 3);
  queue?.setMaxConcurrentDownloads?.(maxConcurrent);

  const notificationsEnabled = parseStoredBool(storageGet("vesper-notifications"), false);
  appService?.setNotifications?.(notificationsEnabled);

  const preventSleep = parseStoredBool(storageGet("vesper-prevent-sleep"), true);
  if (powerSave) powerSave.enabled = preventSleep;
  appService?.setPowerSaveBlocker?.(preventSleep);

  const clipboardEnabled = parseStoredBool(storageGet("vesper-clipboard-watcher"), false);
  if (clipboardEnabled) clipboard?.start?.();
  else clipboard?.stop?.();

  const closeToTray = parseStoredBool(storageGet("vesper-close-to-tray"), false);
  return { maxConcurrent, notificationsEnabled, preventSleep, clipboardEnabled, closeToTray };
}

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
  const powerSave = { enabled: true };
  const startSleepBlocker = () => {
    if (!powerSave.enabled) return;
    try { if (powerSaveId === undefined && electron.powerSaveBlocker) powerSaveId = electron.powerSaveBlocker.start("prevent-display-sleep"); } catch {}
  };
  const stopSleepBlocker = () => {
    try { if (powerSaveId !== undefined && electron.powerSaveBlocker) { electron.powerSaveBlocker.stop(powerSaveId); powerSaveId = undefined; } } catch {}
  };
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
    startSleepBlocker,
    stopSleepBlocker,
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
  const subtitleJobs = new SubtitleJobs(new SubtitleProcessor({
    ffmpegPath: () => ffmpeg.binary,
    whisperCli: env("WHISPER_CLI"),
    whisperModel: env("WHISPER_MODEL"),
    translationModel: env("SUBTITLE_TRANSLATION_MODEL"),
    index(filename, track, resolvedFilename) {
      if (!librarySetting("indexSubtitlesForSearch")) return;
      const asset = library.findByFilename(filename) || (resolvedFilename && library.findByFilename(resolvedFilename));
      if (!asset) return;
      const playlistId = library.getPlaylistIdByHash(asset.hash);
      if (playlistId) library.persistSubtitleTrack({ ...track, playlistId, assetHash: asset.hash });
    },
  }));
  const shouldAutoImport = (configuration) => {
    try {
      if (librarySetting("enableLibrary") === false) return false;
      const omit = librarySetting("omitConfigurationFromLibraryImport");
      if (Array.isArray(omit) && omit.includes(configuration)) return false;
    } catch {}
    return true;
  };
  const autoImportCompletedDownload = async (task) => {
    const { MediaImporter } = require("../library/media-importer");
    const { finishDownload } = require("../download/download-finish");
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
  const shouldCloseToTray = () => parseStoredBool(storageGet("vesper-close-to-tray"), false);
  let tray = null;
  const appService = new AppService({
    dialog,
    shell,
    app,
    queue,
    browserWindows: BrowserWindow,
    vesperHome: dataDir,
    onNotificationsChange: (enabled) => { notifications.enabled = enabled; },
    onPowerSaveChange: (enabled) => {
      powerSave.enabled = Boolean(enabled);
      if (!powerSave.enabled) stopSleepBlocker();
      else if ((queue?.downloadQueue || []).some((task) => ["downloading", "preprocessing"].includes(task.state))) startSleepBlocker();
    },
    shouldCloseToTray,
    minimizeToTray: () => { tray?.create?.(); tray?.minToTray?.(); },
  });
  // 托盘在主窗口创建前构造，所以主窗口用 getter 取当前值。
  const trayController = new TrayController({
    Tray: electron.Tray, Menu: electron.Menu, nativeImage: electron.nativeImage, app, browserWindows: BrowserWindow, getPrimaryWindow: getMainWindow,
    iconPath: path.join(__dirname, "..", "..", "assets", "tray", "stache.ico"),
  });
  tray = new TrayService({ tray: trayController, app, browserWindows: BrowserWindow });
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
  const updater = new UpdateService({ app });
  let deferredTimer = null;
  const startDeferredServices = (delayMs = 2000) => {
    if (deferredTimer) return;
    deferredTimer = setTimeout(() => {
      deferredTimer = null;
      updater.handleSquirrelEvent();
    }, delayMs);
    deferredTimer.unref?.();
  };

  registerIpc({
    ipcMain,
    services: {
      config, database, library, thumbnailService, queue, diagnostics, subscriptions, subscriptionRunner, executor, buildArgs, bundle, backup,
      browserWindows: BrowserWindow,
      clipboard, system, storage, ffmpeg, FFmpegManager, ytdlp, FFmpegCommand, app: appService, appService, tray, installer, SimulatedDownload,
      subtitleIndexer, subtitleJobs, server, pairing, deviceStore, updater, isAppInstalled, openFileWithApp,
      openPlayer: (id, startSeconds) => openPlayer(BrowserWindow, id, startSeconds, windowCache), openLog: (id) => openLog(BrowserWindow, id),
    },
    senderFor: (event) => event.sender,
  });

  const autoClear = storageGet("vesper-auto-clear");
  if (autoClear !== null) queue.setClearFromQueueOnComplete?.(autoClear === "1" || autoClear === "true");
  const systemPreferences = restoreSystemPreferences({ storageGet, queue, appService, clipboard, powerSave });

  // 主窗口创建后调用：把队列事件转发给所有窗口，并同步托盘和下载历史。
  let agentServer;
  const startEventForwarding = () => {
    const cleanup = createEventForwarder(broadcast, queue, {
      setTrayIcon: (downloading) => tray.setTrayIcon?.(downloading),
      onTaskUpdate: (task) => {
        if (task?.metadata?.is_cleared) return;
        if (["complete", "error", "canceled", "paused", "ready"].includes(task.state)) downloadHistory.upsert(recordFromTask(task));
      },
    });
    const token = process.env.VESPER_AGENT_API_TOKEN;
    if (token) {
      try {
        const { AgentDownloads } = require("../download/agent-downloads");
        const { AgentServer, readAgentPort } = require("../server/agent-server");
        const denoPath = path.join(dataDir, process.platform === "win32" ? "deno.exe" : "deno");
        const downloads = new AgentDownloads({ config, library, buildArgs, queue, ytdlp, ffmpegPath: ffmpeg.binary, denoPath });
        agentServer = new AgentServer({ token, port: readAgentPort(process.env.VESPER_AGENT_API_PORT), downloads, subtitles: subtitleJobs });
        agentServer.start().catch((error) => logError("Agent API startup failed", error));
      } catch (error) {
        logError("Agent API configuration failed", error);
      }
    }
    return cleanup;
  };

  // 退出时按顺序停止；每一步独立捕获异常，避免一个失败影响后续清理。
  const shutdown = () => {
    const step = (label, fn) => { try { fn(); } catch (error) { console.error(label + " failed:", error); logger?.write("error", [label + " failed", error]); } };
    step("Agent API stop", () => agentServer?.stop());
    step("subtitle jobs stop", () => subtitleJobs.stop());
    step("deferred init clear", () => { if (deferredTimer) { clearTimeout(deferredTimer); deferredTimer = null; } });
    step("download history mark", () => queue.markInterrupted());
    step("download history flush", () => queue.historyStore?.flush?.());
    step("subscriptions stop", () => subscriptions.stop());
    step("queue stop", () => queue.stopManager());
    step("server stop", () => { if (server?.stop) server.stop().catch(() => {}); });
    step("clipboard stop", () => clipboard.stop());
    step("database close", () => database.close());
  };

  return {
    logger, windowCache, config, database, queue, subscriptions, server, updater, clipboard, library, tray, storage,
    systemPreferences, shouldCloseToTray,
    autoClear: autoClear === "1" || autoClear === "true",
    uiLanguage: storageGet("vesper-ui-language") || "en",
    startEventForwarding, startDeferredServices, shutdown,
  };
}

module.exports = { createServices, restoreSystemPreferences, parseStoredBool, parseStoredConcurrency };
