"use strict";

class TrayService {
  constructor(options) {
    this.tray = options.tray;
    this.app = options.app;
    this.browserWindows = options.browserWindows;
    this.primaryWindow = options.primaryWindow;
  }

  create() {
    this.tray.createTrayIcon();
    return { ok: true };
  }

  minToTray() {
    this.tray.toggleMinimize();
    return { ok: true };
  }

  remove() {
    this.tray.removeTrayIcon();
    return { ok: true };
  }

  showApp() {
    this.tray.showApp();
    return { ok: true };
  }
}

module.exports = { TrayService };
