"use strict";

// 数据库锁、权限错误等启动失败必须是“可理解的提示”，不能变成未处理的
// Promise 异常，更不能留下一个空窗口或继续运行半初始化服务。
function classifyStartupError(error) {
  const message = String(error && error.message || error || "");
  if (/SQLITE_BUSY|database is locked/i.test(message)) {
    return { code: "DATABASE_LOCKED", message: "媒体库数据库正被另一个进程占用。请先关闭旧的 Vesper/Stacher 进程后再启动。", retryable: true };
  }
  if (/SQLITE_CANTOPEN|unable to open database|EACCES|EPERM/i.test(message)) {
    return { code: "DATABASE_PERMISSION", message: "无法打开媒体库数据库，请检查数据目录权限或磁盘空间。", retryable: true };
  }
  if (/better-sqlite3|NODE_MODULE_VERSION|was compiled against a different Node/i.test(message)) {
    return { code: "NATIVE_MODULE_MISMATCH", message: "SQLite 原生模块与当前 Electron 版本不匹配，请重新安装依赖。", retryable: true };
  }
  return { code: "STARTUP_FAILED", message: message || "启动失败，请查看本地日志。", retryable: false };
}

async function runStartup(init, options = {}) {
  const dialog = options.dialog;
  const logger = options.logger || null;
  try {
    await init();
    return { ok: true };
  } catch (error) {
    const classified = classifyStartupError(error);
    try { logger?.write?.("error", ["startup failed", classified.code, error]); } catch {}
    try { console.error("[startup] " + classified.code + ": " + classified.message); } catch {}
    try {
      await dialog?.showMessageBox?.({
        type: "error",
        title: "Vesper 启动失败",
        message: classified.message,
        detail: classified.code,
        buttons: ["退出"],
      });
    } catch {}
    try { options.quit?.(); } catch {}
    return { ok: false, ...classified };
  }
}

module.exports = { classifyStartupError, runStartup };
