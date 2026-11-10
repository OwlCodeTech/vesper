"use strict";

const { spawn } = require("child_process");
const path = require("path");

class UpdateService {
  constructor(options = {}) {
    this.app = options.app;
    this.autoUpdater = options.autoUpdater;
    // 第 14 节：不再内置原作者更新源。只有使用者显式配置 updateUrl 时才启用更新。
    this.updateUrl = options.updateUrl || process.env.STACHER_UPDATE_URL || null;
    this.checkIntervalMs = options.checkIntervalMs || 60 * 60 * 1000;
    this.initialRecheckMs = options.initialRecheckMs ?? 10000;
    this.timer = null;
    this.recheckTimer = null;
    this.isPackaged = Boolean(options.isPackaged ?? this.app?.isPackaged);
    this.onError = options.onError || ((error) => console.log("Error fetching updates", error));
    this.onDownloaded = options.onDownloaded || (() => {});
    this.onAvailable = options.onAvailable || (() => console.log("Update available"));
    this.onNotAvailable = options.onNotAvailable || (() => console.log("Update not available.  All up to date!"));
    this.spawn = options.spawn || spawn;
    this.registered = false;
  }

  handleSquirrelEvent() {
    const argv = process.argv;
    if (argv.length < 2) return false;
    const updateExe = path.resolve(path.dirname(process.execPath), "..", "Update.exe");
    const exeName = path.basename(process.execPath);
    const runUpdate = (args) => {
      try {
        const child = this.spawn(updateExe, args, { detached: true });
        if (child && child.unref) child.unref();
        return child;
      } catch (error) {
        console.log(error);
        return null;
      }
    };
    switch (argv[1]) {
      case "--squirrel-install":
      case "--squirrel-updated":
        runUpdate(["--createShortcut", exeName]);
        setTimeout(() => this.app?.quit(), 1000);
        return true;
      case "--squirrel-uninstall":
        runUpdate(["--removeShortcut", exeName]);
        setTimeout(() => this.app?.quit(), 1000);
        return true;
      case "--squirrel-obsolete":
        this.app?.quit();
        return true;
      default:
        return false;
    }
  }

  registerAutoUpdater() {
    if (!this.autoUpdater || this.registered) return;
    this.registered = true;
    this.autoUpdater.setFeedURL({ url: this.updateUrl });
    this.autoUpdater.on("error", (error) => this.onError(error));
    this.autoUpdater.on("update-available", () => this.onAvailable());
    this.autoUpdater.on("update-downloaded", () => this.onDownloaded());
    this.autoUpdater.on("update-not-available", () => this.onNotAvailable());
  }

  init() {
    if (this.handleSquirrelEvent()) return { handled: true };
    if (!this.isPackaged || !this.autoUpdater) return { available: false, reason: "not packaged" };
    if (!this.updateUrl) return { available: false, reason: "no update source configured" };
    this.registerAutoUpdater();
    this.autoUpdater.checkForUpdates();
    this.recheckTimer = setTimeout(() => this.autoUpdater.checkForUpdates(), this.initialRecheckMs);
    if (this.recheckTimer.unref) this.recheckTimer.unref();
    this.timer = setInterval(() => this.autoUpdater.checkForUpdates(), this.checkIntervalMs);
    if (this.timer.unref) this.timer.unref();
    this.app?.on?.("before-quit", () => this.stop());
    return { available: true, updateUrl: this.updateUrl };
  }

  quitAndInstall() {
    if (!this.autoUpdater) return { error: "updater unavailable" };
    this.autoUpdater.quitAndInstall();
    return { ok: true };
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    if (this.recheckTimer) clearTimeout(this.recheckTimer);
    this.timer = null;
    this.recheckTimer = null;
  }
}

module.exports = { UpdateService };
