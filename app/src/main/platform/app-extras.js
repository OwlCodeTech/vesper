"use strict";

const fs = require("fs");
const { execFileSync, spawn } = require("child_process");

async function isAppInstalled(name) {
  if (process.platform === "win32") {
    const keys = [
      "HKLM" + String.fromCharCode(92) + "SOFTWARE" + String.fromCharCode(92) + "Microsoft" + String.fromCharCode(92) + "Windows" + String.fromCharCode(92) + "CurrentVersion" + String.fromCharCode(92) + "Uninstall",
      "HKLM" + String.fromCharCode(92) + "SOFTWARE" + String.fromCharCode(92) + "WOW6432Node" + String.fromCharCode(92) + "Microsoft" + String.fromCharCode(92) + "Windows" + String.fromCharCode(92) + "CurrentVersion" + String.fromCharCode(92) + "Uninstall",
      "HKCU" + String.fromCharCode(92) + "SOFTWARE" + String.fromCharCode(92) + "Microsoft" + String.fromCharCode(92) + "Windows" + String.fromCharCode(92) + "CurrentVersion" + String.fromCharCode(92) + "Uninstall",
    ];
    const executable = "C:" + String.fromCharCode(92) + "Windows" + String.fromCharCode(92) + "System32" + String.fromCharCode(92) + "reg.exe";
    const target = String(name).toLowerCase();
    for (const key of keys) {
      try {
        const output = execFileSync(executable, ["query", key], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
        if (output.toLowerCase().includes(target)) return true;
      } catch {}
    }
    return false;
  }
  if (process.platform === "darwin") return fs.existsSync("/Applications/" + name + ".app");
  try { execFileSync("which", [name]); return true; } catch { return false; }
}

function openFileWithApp(filePath, appName, shell) {
  if (appName === "default" || !appName) return shell.openPath(filePath);
  return new Promise((resolve, reject) => {
    const child = spawn(appName, [filePath], { detached: true, stdio: "ignore" });
    child.once("error", reject);
    child.once("spawn", () => { child.unref(); resolve(""); });
  });
}

module.exports = { isAppInstalled, openFileWithApp };
