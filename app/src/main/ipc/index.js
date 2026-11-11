"use strict";

// IPC 注册入口：按领域合并各文件导出的处理函数。通道名不可修改，只能新增。
const DOMAINS = [
  require("./config"),
  require("./download"),
  require("./tools"),
  require("./library"),
  require("./server"),
  require("./subscriptions"),
  require("./system"),
];
const { createEventForwarder } = require("./event-forwarder");

function registerIpc({ ipcMain, services, senderFor }) {
  const allWindows = () => {
    if (services.browserWindows?.getAllWindows) return services.browserWindows.getAllWindows();
    try { return require("electron").BrowserWindow?.getAllWindows?.() || []; } catch { return []; }
  };
  const broadcast = (channel, ...args) => {
    for (const win of allWindows()) win.webContents?.send?.(channel, ...args);
  };
  const context = { services, senderFor, broadcast, allWindows };
  const handlers = {};
  for (const create of DOMAINS) {
    for (const [channel, handler] of Object.entries(create(context))) {
      if (handlers[channel]) throw new Error("Duplicate IPC channel: " + channel);
      handlers[channel] = handler;
    }
  }

  for (const [channel, handler] of Object.entries(handlers)) {
    ipcMain.handle(channel, async (event, ...args) => handler(event, ...args));
  }

  if (ipcMain.on) {
    ipcMain.on("vesperstorage:getItem", (event, key) => {
      event.returnValue = services.storage?.getItem?.(key);
    });
  }

  return Object.keys(handlers);
}

module.exports = { registerIpc, createEventForwarder };
