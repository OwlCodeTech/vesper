"use strict";

const path = require("path");

function createAuxWindow(BrowserWindow, options) {
  return new BrowserWindow({
    ...options,
    icon: options.icon || path.join(__dirname, "..", "assets", "app-icon.ico"),
    autoHideMenuBar: true,
    frame: false,
    titleBarStyle: "hidden",
    fullscreenable: false,
    webPreferences: {
      preload: path.join(__dirname, "..", "preload", "index.js"),
      devTools: false,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false,
    },
  });
}

function rendererPage(name) {
  return path.join(__dirname, "..", "renderer", name);
}

function openPlayer(BrowserWindow, id, startSeconds = 0) {
  const win = createAuxWindow(BrowserWindow, { width: 600, height: 400, title: "Vesper Player" });
  const query = { page: "player", value: id };
  if (Number(startSeconds) > 0) query.start = String(Number(startSeconds));
  win.loadFile(rendererPage("index.html"), { query });
  return win;
}

function openLog(BrowserWindow, id) {
  const win = createAuxWindow(BrowserWindow, { width: 1000, height: 510, title: "Vesper Log Viewer" });
  win.loadFile(rendererPage("index.html"), { query: { page: "log", value: id } });
  return win;
}

module.exports = { createAuxWindow, openPlayer, openLog };
