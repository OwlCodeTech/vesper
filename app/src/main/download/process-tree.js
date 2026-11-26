"use strict";

const { spawn: defaultSpawn } = require("child_process");

// Windows 上 child.kill() 只结束 yt-dlp 本身，它启动的 ffmpeg 会继续运行并占用文件。
// 这里用 taskkill /T 结束整棵进程树；其他平台或无 pid 时退回 child.kill(signal)。
function killProcessTree(child, signal = "SIGTERM", options = {}) {
  if (!child) return false;
  const platform = options.platform || process.platform;
  const spawn = options.spawn || defaultSpawn;
  if (platform === "win32" && child.pid) {
    try {
      const killer = spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
      killer?.once?.("error", () => { try { child.kill(signal); } catch {} });
      return true;
    } catch {
      // 落到下面的普通结束方式
    }
  }
  try { return child.kill(signal); } catch { return false; }
}

module.exports = { killProcessTree };
