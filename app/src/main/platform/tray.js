"use strict";

const path = require("path");

class TrayController {
  get primaryWindow() { return this.getPrimaryWindow(); }
  set primaryWindow(value) { this.getPrimaryWindow = () => value; }

  constructor(options) {
    this.Tray = options.Tray;
    this.Menu = options.Menu;
    this.nativeImage = options.nativeImage;
    this.app = options.app;
    this.browserWindows = options.browserWindows;
    this.getPrimaryWindow = options.getPrimaryWindow || (() => options.primaryWindow);
    this.trayPath = path.join(__dirname, "..", "..", "assets", "tray");
    this.iconPath = options.iconPath || path.join(this.trayPath, process.platform === "win32" ? "stache.ico" : "stacheTemplate@1x.png");
    this.inProgressIconPath = path.join(this.trayPath, process.platform === "win32" ? "inProgress.ico" : "inProgressTemplate@1x.png");
    this.tray = null;
    this.window = null;
    this.minimized = false;
    this.createWindow = options.createWindow || (() => null);
  }

  createTrayIcon() {
    if (this.tray) return;
    this.tray = new this.Tray(this.nativeImage.createFromPath(this.iconPath));
    this.tray.setToolTip("Vesper");
    const menu = this.Menu.buildFromTemplate([
      { label: "Hide/Show Vesper", click: () => this.toggleMinimize() },
      { label: "Quit", click: () => this.app.quit() },
    ]);
    this.tray.on("right-click", () => this.tray?.popUpContextMenu(menu));
    this.window = this.createWindow();
  }

  setTrayIcon(downloading) {
    if (!this.tray) return;
    const file = downloading ? this.inProgressIconPath : this.iconPath;
    this.tray.setImage(this.nativeImage.createFromPath(file));
  }

  toggleMinimize() {
    if (!this.tray) return;
    if (this.minimized) this.unminimizeFromTray(); else this.minimizeToTray();
    this.minimized = !this.minimized;
  }

  minimizeToTray() {
    if (!this.tray) return;
    for (const win of this.browserWindows.getAllWindows()) win.hide();
    if (process.platform === "darwin") this.app.dock?.hide();
  }

  unminimizeFromTray() {
    for (const win of this.browserWindows.getAllWindows()) win.show();
    if (process.platform === "darwin") this.app.dock?.show();
    this.primaryWindow?.show?.();
    this.primaryWindow?.focus?.();
  }

  showApp() {
    if (this.minimized) { this.unminimizeFromTray(); this.minimized = false; }
    else { this.primaryWindow?.show?.(); this.primaryWindow?.focus?.(); }
    this.window?.hide?.();
  }

  toggleWindow() {
    if (!this.window) return;
    if (this.window.isVisible()) this.window.hide(); else this.window.show();
  }

  removeTrayIcon() {
    if (!this.tray) return;
    this.tray.destroy();
    this.tray = null;
    this.window?.destroy?.();
    this.window = null;
  }
}

module.exports = { TrayController };
