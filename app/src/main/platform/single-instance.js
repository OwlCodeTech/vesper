"use strict";

// 只允许一个 Vesper 主实例运行，避免两个进程同时打开 SQLite 与下载队列。
function acquireSingleInstanceLock(app) {
  if (!app || typeof app.requestSingleInstanceLock !== "function") {
    return { acquired: true, supported: false };
  }
  const acquired = Boolean(app.requestSingleInstanceLock());
  return { acquired, supported: true };
}

function focusPrimaryWindow(getWindow) {
  try {
    const win = typeof getWindow === "function" ? getWindow() : getWindow;
    if (!win || win.isDestroyed?.()) return false;
    if (win.isMinimized?.()) win.restore?.();
    win.show?.();
    win.focus?.();
    return true;
  } catch {
    return false;
  }
}

function installSingleInstance(app, getWindow) {
  const result = acquireSingleInstanceLock(app);
  if (result.acquired && result.supported && typeof app.on === "function") {
    app.on("second-instance", () => focusPrimaryWindow(getWindow));
  }
  return result;
}

module.exports = { acquireSingleInstanceLock, focusPrimaryWindow, installSingleInstance };
