"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const CHROMIUM_USER_DATA_DIRS = {
  chrome: ["Google", "Chrome", "User Data"],
  edge: ["Microsoft", "Edge", "User Data"],
  brave: ["BraveSoftware", "Brave-Browser", "User Data"],
  chromium: ["Chromium", "User Data"],
  vivaldi: ["Vivaldi", "User Data"],
};

const COOKIE_SIDEFILES = ["Cookies-wal", "Cookies-shm", "Cookies-journal"];

function parseBrowserCookieSpec(spec) {
  if (typeof spec !== "string" || !spec.trim()) return null;
  const trimmed = spec.trim();
  const containerIndex = trimmed.indexOf("::");
  const head = containerIndex >= 0 ? trimmed.slice(0, containerIndex) : trimmed;
  const container = containerIndex >= 0 ? trimmed.slice(containerIndex + 2) : "";
  const profileIndex = head.indexOf(":");
  const browserAndKeyring = profileIndex >= 0 ? head.slice(0, profileIndex) : head;
  const profile = profileIndex >= 0 ? head.slice(profileIndex + 1) : "";
  const keyringIndex = browserAndKeyring.indexOf("+");
  const browser = (keyringIndex >= 0 ? browserAndKeyring.slice(0, keyringIndex) : browserAndKeyring).toLowerCase();
  const keyring = keyringIndex >= 0 ? browserAndKeyring.slice(keyringIndex + 1) : "";
  if (!browser) return null;
  return { browser, keyring, profile, container };
}

function formatBrowserCookieSpec({ browser, keyring, profile, container }) {
  let result = browser;
  if (keyring) result += "+" + keyring;
  if (profile) result += ":" + profile;
  if (container) result += "::" + container;
  return result;
}

function isExplicitPath(profile) {
  return Boolean(profile) && (/[\\/]/.test(profile) || profile.includes(":") || path.isAbsolute(profile));
}

function isSafeProfileName(name) {
  return Boolean(name) && name !== "." && name !== ".." && !/[\\/:*?"<>|]/.test(name);
}

function findCookiesFile(profileDir) {
  const networkDir = path.join(profileDir, "Network");
  const networkCookies = path.join(networkDir, "Cookies");
  if (fs.existsSync(networkCookies)) {
    return { dir: networkDir, relativeSubdir: "Network", cookiesFile: networkCookies };
  }
  const legacyCookies = path.join(profileDir, "Cookies");
  if (fs.existsSync(legacyCookies)) {
    return { dir: profileDir, relativeSubdir: "", cookiesFile: legacyCookies };
  }
  return null;
}

function listCandidateProfiles(userDataDir, requestedProfile) {
  if (requestedProfile) {
    if (!isSafeProfileName(requestedProfile)) return [];
    const profileDir = path.join(userDataDir, requestedProfile);
    const located = findCookiesFile(profileDir);
    return located ? [{ name: requestedProfile, ...located }] : [];
  }
  let entries;
  try {
    entries = fs.readdirSync(userDataDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const candidates = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (entry.name !== "Default" && !entry.name.startsWith("Profile ")) continue;
    const profileDir = path.join(userDataDir, entry.name);
    const located = findCookiesFile(profileDir);
    if (!located) continue;
    let mtimeMs = 0;
    try { mtimeMs = fs.statSync(located.cookiesFile).mtimeMs || 0; } catch {}
    candidates.push({ name: entry.name, mtimeMs, ...located });
  }
  candidates.sort((left, right) => {
    if (left.name === "Default") return -1;
    if (right.name === "Default") return 1;
    return right.mtimeMs - left.mtimeMs;
  });
  return candidates;
}

function removeDirQuietly(targetDir) {
  if (!targetDir) return;
  try {
    fs.rmSync(targetDir, { recursive: true, force: true });
  } catch {}
}

function createProfileMirror({ userDataDir, candidate, tempRoot, copyFile }) {
  const localStateSrc = path.join(userDataDir, "Local State");
  if (!fs.existsSync(localStateSrc)) return null;
  const tempDir = fs.mkdtempSync(path.join(tempRoot, "vesper-cookies-"));
  try {
    copyFile(localStateSrc, path.join(tempDir, "Local State"));
    const targetProfileDir = path.join(tempDir, candidate.name);
    const targetCookieDir = candidate.relativeSubdir
      ? path.join(targetProfileDir, candidate.relativeSubdir)
      : targetProfileDir;
    fs.mkdirSync(targetCookieDir, { recursive: true });
    copyFile(candidate.cookiesFile, path.join(targetCookieDir, "Cookies"));
    for (const sidefile of COOKIE_SIDEFILES) {
      const srcSidefile = path.join(candidate.dir, sidefile);
      if (!fs.existsSync(srcSidefile)) continue;
      try {
        copyFile(srcSidefile, path.join(targetCookieDir, sidefile));
      } catch {}
    }
    return { tempDir, profilePath: targetProfileDir };
  } catch {
    removeDirQuietly(tempDir);
    return null;
  }
}

function mirrorBrowserCookieSpec(specValue, options = {}) {
  const platform = options.platform || process.platform;
  if (platform !== "win32") return null;
  const parsed = parseBrowserCookieSpec(specValue);
  if (!parsed || isExplicitPath(parsed.profile)) return null;
  const relativeDir = CHROMIUM_USER_DATA_DIRS[parsed.browser];
  if (!relativeDir) return null;
  const localAppData = options.localAppData !== undefined ? options.localAppData : process.env.LOCALAPPDATA;
  if (!localAppData) return null;
  const userDataDir = path.join(localAppData, ...relativeDir);
  if (!fs.existsSync(userDataDir)) return null;
  const tempRoot = options.tempRoot || os.tmpdir();
  const copyFile = options.copyFile || fs.copyFileSync;
  const candidates = listCandidateProfiles(userDataDir, parsed.profile);
  for (const candidate of candidates) {
    const mirror = createProfileMirror({ userDataDir, candidate, tempRoot, copyFile });
    if (!mirror) continue;
    return {
      spec: formatBrowserCookieSpec({
        browser: parsed.browser,
        keyring: parsed.keyring,
        profile: mirror.profilePath,
        container: parsed.container,
      }),
      tempDir: mirror.tempDir,
    };
  }
  return null;
}

function prepareBrowserCookieArgs(args, options = {}) {
  const input = Array.isArray(args) ? [...args] : [];
  const tempDirs = [];
  let mirrored = false;

  for (let index = 0; index < input.length; index++) {
    const token = String(input[index]);
    if (token === "--cookies-from-browser" && index + 1 < input.length) {
      const result = mirrorBrowserCookieSpec(String(input[index + 1]), options);
      if (result) {
        input[index + 1] = result.spec;
        tempDirs.push(result.tempDir);
        mirrored = true;
      }
      index += 1;
      continue;
    }
    if (token.startsWith("--cookies-from-browser=")) {
      const value = token.slice("--cookies-from-browser=".length);
      const result = mirrorBrowserCookieSpec(value, options);
      if (result) {
        input[index] = "--cookies-from-browser=" + result.spec;
        tempDirs.push(result.tempDir);
        mirrored = true;
      }
    }
  }

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    for (const dir of tempDirs) removeDirQuietly(dir);
  };

  return { args: input, cleanup, mirrored, tempDirs };
}

module.exports = {
  CHROMIUM_USER_DATA_DIRS,
  parseBrowserCookieSpec,
  formatBrowserCookieSpec,
  prepareBrowserCookieArgs,
};
