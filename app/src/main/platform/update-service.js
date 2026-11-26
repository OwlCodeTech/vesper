"use strict";

const { spawn } = require("child_process");
const path = require("path");
const { isBlockedUrl } = require("./network-guard");

function releaseUrl(value, base) {
  let url;
  try { url = new URL(value, base); } catch {}
  if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password || isBlockedUrl(url.href)) {
    throw new Error("更新地址和下载地址必须是允许访问的 HTTP 或 HTTPS 链接");
  }
  return url.href;
}

class UpdateService {
  constructor(options = {}) {
    this.app = options.app;
    this.version = options.version || this.app?.getVersion?.();
    this.spawn = options.spawn || spawn;
  }

  handleSquirrelEvent() {
    const argv = process.argv;
    if (argv.length < 2) return false;
    const updateExe = path.resolve(path.dirname(process.execPath), "..", "Update.exe");
    const exeName = path.basename(process.execPath);
    const runUpdate = (args) => {
      try {
        const child = this.spawn(updateExe, args, { detached: true });
        if (child && child.unref) child.unref();
        return child;
      } catch (error) {
        console.log(error);
        return null;
      }
    };
    switch (argv[1]) {
      case "--squirrel-install":
      case "--squirrel-updated":
        runUpdate(["--createShortcut", exeName]);
        setTimeout(() => this.app?.quit(), 1000);
        return true;
      case "--squirrel-uninstall":
        runUpdate(["--removeShortcut", exeName]);
        setTimeout(() => this.app?.quit(), 1000);
        return true;
      case "--squirrel-obsolete":
        this.app?.quit();
        return true;
      default:
        return false;
    }
  }

  async check(address) {
    const currentVersion = this.version;
    const source = typeof address === "string" ? address.trim() : "";
    if (!source) return { status: "unconfigured", currentVersion };
    const sourceUrl = releaseUrl(source);
    const response = await fetch(sourceUrl, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error("发布地址返回 HTTP " + response.status);
    const release = await response.json().catch(() => null);
    const semver = require("semver");
    const version = typeof release?.version === "string" ? semver.valid(release.version) : null;
    if (!version) throw new Error("发布信息缺少有效的版本号");
    if (!semver.gt(version, currentVersion)) return { status: "current", currentVersion };
    const download = release.downloadUrl;
    if (typeof download !== "string" || !download.trim()) throw new Error("发布信息缺少下载地址");
    return { status: "available", currentVersion, version, downloadUrl: releaseUrl(download, response.url || sourceUrl) };
  }
}

module.exports = { UpdateService };
