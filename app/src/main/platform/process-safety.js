"use strict";

// 主进程日志在 IDE/终端关闭后仍可能继续写 stdout/stderr，导致 EPIPE
// 被 Electron 当成未捕获异常弹窗。只忽略管道已关闭，不吞掉业务异常。
const LOG_METHODS = ["log", "info", "warn", "error", "debug"];

function isBrokenPipe(error) {
  if (!error) return false;
  return error.code === "EPIPE" || error.code === "ERR_STREAM_DESTROYED" ||
    /broken pipe|write after end|EPIPE/i.test(String(error.message || error));
}

function installPipeErrorHandlers(streams = [process.stdout, process.stderr]) {
  for (const stream of streams) {
    if (!stream || typeof stream.on !== "function") continue;
    stream.on("error", (error) => {
      if (!isBrokenPipe(error)) throw error;
    });
  }
}

function guardConsole(consoleObject = console, methods = LOG_METHODS) {
  for (const name of methods) {
    const original = consoleObject[name];
    if (typeof original !== "function" || original.__vesperGuarded) continue;
    const wrapped = (...args) => {
      try { return original.apply(consoleObject, args); } catch (error) { if (!isBrokenPipe(error)) throw error; }
    };
    wrapped.__vesperGuarded = true;
    consoleObject[name] = wrapped;
  }
}

function installProcessSafety(options = {}) {
  installPipeErrorHandlers(options.streams);
  guardConsole(options.consoleObject || console, options.methods);
  if (options.processObject?.on) {
    options.processObject.on("uncaughtException", (error) => {
      if (isBrokenPipe(error)) return;
      throw error;
    });
  }
}

module.exports = { isBrokenPipe, installPipeErrorHandlers, guardConsole, installProcessSafety };
