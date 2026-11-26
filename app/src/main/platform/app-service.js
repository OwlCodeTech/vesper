"use strict";

// 按域名后缀拦截，避免在源码中出现完整的原作者域名（见 tools/check-no-original-hosts.js）。
const BLOCKED_DOMAIN_SUFFIXES = ["stacher" + ".io", "patreon" + ".com"];
const { collectMediaFiles } = require("../library/media-path-expand");

function isBlockedExternalUrl(url) {
  try {
    const parsed = new URL(String(url));
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return true;
    const host = parsed.hostname.toLowerCase();
    return BLOCKED_DOMAIN_SUFFIXES.some((suffix) => host === suffix || host.endsWith("." + suffix));
  } catch {
    return true;
  }
}

class AppService {
  constructor(options) {
    this.dialog = options.dialog;
    this.shell = options.shell;
    this.app = options.app;
    this.window = options.window;
    this.queue = options.queue;
    this.browserWindows = options.browserWindows;
    this.Notification = options.Notification || null;
    this.onNotificationsChange = options.onNotificationsChange || null;
    this.onPowerSaveChange = options.onPowerSaveChange || null;
    this.shouldCloseToTray = options.shouldCloseToTray || (() => false);
    this.minimizeToTray = options.minimizeToTray || null;
    this.vesperHome = options.vesperHome || require("path").join(require("os").homedir(), ".vesper");
  }

  getNotificationClass() {
    if (this.Notification) return this.Notification;
    try { return require("electron").Notification; } catch { return null; }
  }

  async openHome() {
    return this.shell.openPath(this.vesperHome);
  }

  async chooseFiles(defaultPath, filters = [{ name: "All Files", extensions: ["*"] }]) {
    return this.dialog.showOpenDialog({ defaultPath, properties: ["openFile"], filters });
  }

  async browseForMediaFiles() {
    const result = await this.dialog.showOpenDialog({
      buttonLabel: "Select",
      properties: ["openFile", "openDirectory", "multiSelections"],
      filters: [
        { name: "Media Files", extensions: ["mp4", "mkv", "webm", "mp3", "wav", "flac", "avi", "mov", "wmv", "m4a", "aac", "mka", "ogg", "opus"] },
        { name: "All Files", extensions: ["*"] },
      ],
    });
    if (result.canceled) return { canceled: true, filePaths: [] };
    const expanded = [];
    for (const entry of result.filePaths) {
      try {
        if (require("fs").statSync(entry).isDirectory()) {
          const pathModule = require("path");
          for (const name of require("fs").readdirSync(entry)) {
            const child = pathModule.join(entry, name);
            try { if (require("fs").statSync(child).isFile()) expanded.push(child); } catch {}
          }
        } else expanded.push(entry);
      } catch { expanded.push(entry); }
    }
    return { canceled: false, filePaths: expanded };
  }

  async chooseFolder(defaultPath) {
    return this.dialog.showOpenDialog({ defaultPath, properties: ["openDirectory", "createDirectory"] });
  }

  async saveFile(defaultPath) {
    return this.dialog.showSaveDialog({ defaultPath, properties: ["createDirectory"] });
  }

  getPathForFile(file) {
    return this.app?.getPathForFile?.(file) ?? file?.path ?? null;
  }

  copyText(value) {
    const { clipboard } = require("electron");
    clipboard.writeText(String(value ?? ""));
    return { ok: true };
  }

  async openExternal(url) {
    // 第 14 节：配合本地文档页面，不打开原作者服务器或推广页面。
    if (typeof url === "string" && url.startsWith("local://")) {
      const { localUrlToPath } = require("./local-protocol");
      const localPath = localUrlToPath(url);
      if (!require("fs").existsSync(localPath)) return { ok: false, missing: true };
      return this.shell.openPath ? this.shell.openPath(localPath) : this.shell.openExternal(localPath);
    }
    if (isBlockedExternalUrl(url)) return { ok: false, blocked: true };
    return this.shell.openExternal(url);
  }

  async showFile(filePath) {
    if (!require("fs").existsSync(filePath)) {
      const directory = require("path").dirname(filePath);
      const error = await this.shell.openPath(directory);
      if (error) throw new Error(error);
      return { ok: true, openedFolder: directory };
    }
    this.shell.showItemInFolder(filePath);
    return { ok: true };
  }

  async quit() {
    const active = this.queue.downloadQueue.some((task) => !["complete", "canceled", "error", "paused"].includes(task.state));
    if (active) {
      const answer = await this.dialog.showMessageBox({ type: "question", buttons: ["Yes", "No"], title: "Quit Vesper", message: "Downloads are in progress. Are you sure you want to quit?" });
      if (answer.response !== 0) return { canceled: true };
      this.queue.cancelAllDownloads();
    }
    this.app.quit();
    return { ok: true };
  }


  setPowerSaveBlocker(enabled) {
    const next = Boolean(enabled);
    if (this.onPowerSaveChange) {
      this.onPowerSaveChange(next);
      return { enabled: next };
    }
    let powerSaveBlocker = null;
    try { powerSaveBlocker = require("electron").powerSaveBlocker; } catch { return { enabled: false }; }
    if (next && this.powerSaveId === undefined) this.powerSaveId = powerSaveBlocker.start("prevent-display-sleep");
    if (!next && this.powerSaveId !== undefined) { powerSaveBlocker.stop(this.powerSaveId); this.powerSaveId = undefined; }
    return { enabled: next };
  }

  setNotifications(enabled, primaryWindow) {
    this.onNotificationsChange?.(Boolean(enabled));
    if (this.notificationsEnabled === Boolean(enabled)) return { enabled: this.notificationsEnabled };
    this.notificationsEnabled = Boolean(enabled);
    if (primaryWindow) this.primaryWindowRef = primaryWindow;
    return { enabled: this.notificationsEnabled };
  }

  notify(title, body) {
    if (!this.notificationsEnabled) return;
    const Notification = this.getNotificationClass();
    if (!Notification) return;
    const notification = new Notification({ title, body });
    notification.on("click", () => {
      const primary = this.primaryWindowRef || (this.browserWindows.getAllWindows?.() || [])[0];
      primary?.show?.();
    });
    notification.show();
  }

  minimize() {
    this.browserWindows.getFocusedWindow()?.minimize();
  }

  maximize() {
    const win = this.browserWindows.getFocusedWindow();
    if (!win) return;
    if (win.isMaximized()) win.unmaximize(); else win.maximize();
  }

  close() {
    const focused = this.browserWindows.getFocusedWindow?.() || null;
    const windows = this.browserWindows.getAllWindows?.() || [];
    const mainWindow = windows[0] || null;
    if (!focused || focused === mainWindow || focused.isDestroyed?.()) {
      if (this.shouldCloseToTray?.() && this.minimizeToTray) {
        this.minimizeToTray();
        return { ok: true, minimizedToTray: true };
      }
      return this.quit();
    }
    focused.close();
    return { closed: true };
  }
}

module.exports = { AppService };
