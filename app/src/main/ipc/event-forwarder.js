"use strict";

// 把下载队列和任务事件转发给所有窗口，同时更新托盘图标和下载历史。
function createEventForwarder(broadcast, queue, options = {}) {
  const setTrayIcon = options.setTrayIcon || (() => {});
  const onTaskUpdate = options.onTaskUpdate || (() => {});
  const sendToWindow = (win, channel, ...args) => {
    try {
      if (!win || win.isDestroyed?.() || !win.webContents || win.webContents.isDestroyed?.()) return;
      const frame = win.webContents.mainFrame;
      if (frame && frame.isDestroyed?.()) return;
      win.webContents.send(channel, ...args);
    } catch {}
  };
  const broadcastStatus = (state) => {
    broadcast("download:status", state);
    setTrayIcon(!queue.areAllDownloadsComplete?.());
  };
  const broadcastError = (error, downloadId) => {
    broadcast("download:error", { message: error.message, type: error.type || "unknown_error", code: error.errorCode || "", name: error.name || "", downloadId });
  };
  const cleanups = [];
  const attach = (task) => {
    // 下载中的进度单独走 download:progress，只带进度字段，不带日志。
    const progress = () => {
      const state = typeof task.getProgressState === "function" ? task.getProgressState() : task.getState();
      broadcast("download:progress", state);
      try { onTaskUpdate(task); } catch {}
    };
    const forward = () => {
      broadcastStatus(task.getState());
      try { onTaskUpdate(task); } catch {}
    };
    const fail = (error) => broadcastError(error, task.id);
    task.on("change", forward);
    task.on("download", forward);
    task.on("complete", forward);
    task.on("pause", forward);
    task.on("cancel", forward);
    const onError = (error) => { fail(error); forward(); };
    task.on("error", onError);
    task.on("progress", progress);
    cleanups.push(() => {
      task.off("change", forward);
      task.off("download", forward);
      task.off("complete", forward);
      task.off("pause", forward);
      task.off("cancel", forward);
      task.off("error", onError);
      task.off("progress", progress);
    });

  };
  queue.downloadQueue.forEach(attach);
  const onAdded = (task) => {
    attach(task);
    broadcastStatus(task.getState());
  };
  // 队列入队时发出 task-added，这里只订阅，不改写 addDownload。
  if (typeof queue.on === "function") {
    queue.on("task-added", onAdded);
    cleanups.push(() => queue.off("task-added", onAdded));
  }
  return () => cleanups.forEach((cleanup) => cleanup());
}

module.exports = { createEventForwarder };
