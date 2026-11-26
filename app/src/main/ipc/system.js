"use strict";

const path = require("path");

// IPC：窗口、文件、托盘、存储等系统功能。通道名不可修改，只能新增。
module.exports = function systemHandlers({ services }) {
  return {
    "player:open": (event, value) => {
      const id = value?.metadata?.id ?? value;
      const start = Number(value?.start || 0);
      if (id && typeof id === "object" && id.hash) services.openPlayer(id.hash, start);
      else services.openPlayer(id, start);
      return undefined;
    },
    "log:open": (event, value) => {
      const id = value?.metadata?.id ?? value;
      if (id && typeof id === "object" && id.hash) services.openLog(id.hash);
      else services.openLog(id);
      return undefined;
    },
    "media:command": (event, command, payload) => event.sender.send("media:onCommand", command, payload),
    "vesper:onDragStart": (event, files, icon) => {
      const logoPath = path.join(__dirname, "..", "..", "assets", "tray", "logo.png");
      let thumbnail = null;
      try {
        if (icon) {
          const { nativeImage } = require("electron");
          if (!nativeImage?.createFromDataURL) throw new Error("nativeImage unavailable");
          thumbnail = nativeImage.createFromDataURL(icon);
          const size = thumbnail.getSize();
          thumbnail = thumbnail.resize({ height: 100, width: Math.floor(size.width * (100 / size.height)), quality: "best" });
        }
      } catch (error) {
        if (process.env.STACHER_DEBUG_DRAG) console.warn("Couldn't load nativeImage for thumbnail:", error, typeof icon);
      }
      const clean = (Array.isArray(files) ? files : []).filter(Boolean);
      if (clean.length !== 0 && event.sender.startDrag) {
        event.sender.startDrag({ file: clean[0], files: clean, icon: icon && thumbnail ? thumbnail : logoPath });
      }
    },
    "vesper:quit_and_install": () => ({ error: "请打开下载页手动安装新版本" }),
    "vesper:checkForUpdate": (_event, address) => services.updater.check(address),
    "bundle:exportables": () => services.bundle.exportables(),
    "bundle:export": (_event, options) => services.bundle.export(options),
    "bundle:open": (_event, filePath) => services.bundle.open(filePath),
    "bundle:apply": (_event, options) => services.bundle.apply(options),
    "dbbackup:info": () => services.backup.info(),
    "dbbackup:backup": (_event, targetPath) => services.backup.backup(targetPath),
    "dbbackup:restore": (_event, sourcePath) => services.backup.restore(sourcePath),
    "vesper:browseForMediaFiles": () => services.app.browseForMediaFiles(),
    "vesper:saveFile": (_event, defaultPath) => services.app.saveFile(defaultPath),
    "vesper:saveFolder": (_event, defaultPath) => services.app.chooseFolder(defaultPath),
    "tray:create": () => services.tray.create(),
    "tray:minToTray": () => services.tray.minToTray(),
    "tray:remove": () => services.tray.remove(),
    "tray:showApp": () => services.tray.showApp(),
    "vesper:isAppInstalled": (_event, name) => services.isAppInstalled(name),
    "vesper:getFileDropPath": (_event, file) => services.appService.getPathForFile(file),
    "vesper:expandMediaPaths": (_event, paths) => require("../library/media-path-expand").collectMediaFiles(paths),
    "vesper:exportDiagnostics": (_event, targetPath) => services.diagnostics?.exportWithDialog(services.dialog || require("electron").dialog, targetPath) || { canceled: true },
    "vesper:openFileWithApp": (_event, filePath, appName) => services.system.openFileWithApp(filePath, appName),
    "vesper:importDialog": (event) => event.sender.send("vesper:triggerImport"),
    "vesper:openFile": (_event, defaultPath) => services.app.chooseFiles(defaultPath),
    "vesper:openExternal": (_event, url) => services.app.openExternal(url),
    "vesper:showFile": (_event, filePath) => services.app.showFile(filePath),
    "vesper:copyText": (_event, value) => services.app.copyText(value),
    "vesper:navigate": (_event, url) => services.app.openExternal(url),
    "vesper:openHome": () => services.app.openHome(),
    "vesper:powerSaveBlocker": (_event, value) => services.app.setPowerSaveBlocker(value),
    "vesper:notifications": (_event, value) => services.app.setNotifications(value, services.mainWindow || null),
    "vesper:minimize": () => services.app.minimize(),
    "vesper:maximize": () => services.app.maximize(),
    "vesper:quit": () => services.app.quit(),
    "vesper:setTitleBarTheme": (_event, resolvedTheme) => {
      const isDark = resolvedTheme === "dark";
      const overlay = isDark
        ? { color: "#181B20", symbolColor: "#E5E7EB", height: 40 }
        : { color: "#FFFFFF", symbolColor: "#172033", height: 40 };
      for (const win of services.browserWindows?.getAllWindows?.() || []) {
        try { if (!win.isDestroyed?.()) win.setTitleBarOverlay?.(overlay); } catch {}
      }
      return { ok: true, theme: isDark ? "dark" : "light" };
    },
    "window:minimize": () => services.app.minimize(),
    "window:maximize": () => services.app.maximize(),
    "window:quit": () => services.app.close(),
    "vesper:isClipboardListenerRunning": () => services.clipboard.isRunning(),
    "vesper:startClipboardListener": () => services.clipboard.start(),
    "vesper:stopClipboardListener": () => services.clipboard.stop(),
    "vesperstorage:setItem": (_event, key, value) => services.storage.setItem(key, value),
    "vesperstorage:removeItem": (_event, key) => services.storage.removeItem(key),
    "vesperstorage:clear": () => services.storage.clear(),
    "vesper:renameFile": (_event, source, requestedName) => services.system.renameMediaFile(source, requestedName),
    "vesper:validateFile": (_event, filePath) => services.system.exists(filePath),
  };
};
