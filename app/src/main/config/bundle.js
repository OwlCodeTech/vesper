"use strict";

const fs = require("fs");
const path = require("path");
const { clone, trueUpConfiguration } = require("./config");

const BUNDLE_KIND = "vesper-config-bundle";
const LEGACY_BUNDLE_KIND = "stacher-config-bundle";
const BUNDLE_VERSION = 1;
const PATH_RENDERERS = ["output-chooser", "file", "file-open", "folder", "directory"];

function isPathSetting(item) {
  return Boolean(item) && PATH_RENDERERS.includes(item.renderer) && typeof item.value === "string";
}

function toPortablePath(value, homeDir) {
  if (!homeDir) return value;
  if (value === homeDir) return "~";
  if (value.startsWith(homeDir + "/") || value.startsWith(homeDir + "\\")) return "~" + value.slice(homeDir.length);
  return value;
}

function fromPortablePath(value, homeDir) {
  if (!homeDir) return value;
  if (value === "~") return homeDir;
  if (value.startsWith("~/") || value.startsWith("~\\")) return homeDir + value.slice(1);
  return value;
}

// 会执行本机命令的设置项：pre/post 脚本数组和 yt-dlp 的 --exec 字符串。
function isScriptSetting(item) {
  if (!item || typeof item !== "object") return false;
  return item.command === "prescript" || item.command === "postscript" || item.argument === "--exec";
}

function hasScriptValue(item) {
  if (Array.isArray(item.value)) return item.value.some((line) => String(line ?? "").trim());
  return typeof item.value === "string" && item.value.trim() !== "";
}

function listScripts(config) {
  const scripts = [];
  for (const [section, group] of Object.entries(config || {})) {
    for (const [key, item] of Object.entries(group || {})) {
      if (isScriptSetting(item) && hasScriptValue(item)) {
        scripts.push({ section, key, title: item.title || key, value: Array.isArray(item.value) ? item.value.join("\n") : item.value });
      }
    }
  }
  return scripts;
}

function validateBundle(value) {
  if (!value || typeof value !== "object") return { error: "This file could not be read as a Vesper configuration bundle." };
  if (value.kind !== BUNDLE_KIND && value.kind !== LEGACY_BUNDLE_KIND) return { error: "This file is not a Vesper configuration bundle." };
  if (typeof value.bundleVersion !== "number") return { error: "The bundle version is missing." };
  return { ok: true, bundle: value };
}

function readBundle(filePath) {
  try {
    return validateBundle(JSON.parse(fs.readFileSync(filePath, "utf8")));
  } catch {
    return { error: "This file could not be read as a Vesper configuration bundle." };
  }
}

function exportBundle(options) {
  const {
    configStore,
    configNames = [],
    includeGlobals = false,
    urlPatterns = [],
    urlPatternIds = [],
    subscriptions = [],
    subscriptionIds = [],
    appVersion = "0.1.0",
    platform = process.platform,
    globalStorage = {},
    homeDir = null,
  } = options;
  const bundle = {
    kind: BUNDLE_KIND,
    bundleVersion: BUNDLE_VERSION,
    appVersion,
    platform,
    exportedAt: new Date().toISOString(),
  };
  if (configNames.length) {
    bundle.configurations = {};
    for (const name of configNames) {
      const config = clone(configStore.load(name));
      for (const group of Object.values(config)) {
        for (const item of Object.values(group)) {
          if (isPathSetting(item)) item.value = toPortablePath(item.value, homeDir);
        }
      }
      bundle.configurations[name] = config;
    }
  }
  if (includeGlobals) {
    const globals = {};
    for (const [flatKey, value] of Object.entries(globalStorage || {})) {
      if (value && typeof value === "object" && !Array.isArray(value)) {
        for (const [nestedKey, nestedValue] of Object.entries(value)) {
          if (!globals[flatKey]) globals[flatKey] = {};
          globals[flatKey][nestedKey] = typeof nestedValue === "string" ? toPortablePath(nestedValue, homeDir) : nestedValue;
        }
        continue;
      }
      const separator = flatKey.indexOf(".");
      if (separator < 0) continue;
      const group = flatKey.slice(0, separator);
      const key = flatKey.slice(separator + 1);
      if (!globals[group]) globals[group] = {};
      globals[group][key] = typeof value === "string" ? toPortablePath(value, homeDir) : value;
    }
    bundle.globals = globals;
  }
  if (urlPatternIds.length) bundle.urlPatterns = urlPatterns.filter((item) => urlPatternIds.includes(item.id));
  if (subscriptionIds.length) bundle.subscriptions = subscriptions.filter((item) => subscriptionIds.includes(item.id));
  return bundle;
}

function applyBundle(bundle, options) {
  const {
    configStore,
    configs = [],
    includeGlobals = false,
    globalStorage = new Map(),
    urlPatterns = [],
    urlPatternIndexes = [],
    subscriptions,
    subscriptionIds = [],
    homeDir = null,
    includeScripts = false,
  } = options;
  const warnings = [];
  const imported = { configs: [], globals: 0, urlPatterns: 0, subscriptions: 0 };
  const renamed = {};
  for (const entry of configs) {
    if (entry.bundleName !== entry.targetName) renamed[entry.bundleName] = entry.targetName;
  }
  for (const entry of configs) {
    const config = bundle.configurations?.[entry.bundleName];
    if (!config) {
      warnings.push('Configuration "' + entry.bundleName + '" was not found in the bundle.');
      continue;
    }
    const repaired = trueUpConfiguration(config);
    const overrides = entry.pathOverrides || {};
    for (const [groupName, group] of Object.entries(repaired)) {
      for (const [key, item] of Object.entries(group)) {
        if (!isPathSetting(item)) continue;
        const override = overrides[groupName + "." + key];
        item.value = override !== undefined ? override : fromPortablePath(item.value, homeDir);
      }
    }
    if (!includeScripts) {
      // 不导入脚本时：保留本机同名配置原有的脚本，新配置的脚本清空。
      let existing = null;
      try { if ((configStore.list?.() || []).includes(entry.targetName)) existing = configStore.load(entry.targetName); } catch { existing = null; }
      for (const [groupName, group] of Object.entries(repaired)) {
        for (const [key, item] of Object.entries(group)) {
          if (!isScriptSetting(item)) continue;
          const local = existing?.[groupName]?.[key];
          if (local && isScriptSetting(local)) item.value = clone(local.value);
          else item.value = Array.isArray(item.value) ? [] : "";
        }
      }
    }
    configStore.save(entry.targetName, repaired);
    imported.configs.push(entry.targetName);
  }
  if (includeGlobals && bundle.globals) {
    for (const [group, values] of Object.entries(bundle.globals)) {
      for (const [key, value] of Object.entries(values)) {
        const override = options.globalPathOverrides?.[group + "." + key];
        globalStorage.set(group + "." + key, override !== undefined ? override : (typeof value === "string" ? fromPortablePath(value, homeDir) : value));
        imported.globals += 1;
      }
    }
  }
  for (const index of urlPatternIndexes) {
    const pattern = bundle.urlPatterns?.[index];
    if (pattern) {
      const next = { ...pattern };
      if (next.configuration_name && renamed[next.configuration_name]) next.configuration_name = renamed[next.configuration_name];
      urlPatterns.push(next);
      imported.urlPatterns += 1;
    }
  }
  if (subscriptions && bundle.subscriptions) {
    const existing = new Set((subscriptions.all?.() || []).map((item) => item.id));
    const knownConfigs = new Set([...(configStore.list?.() || []), ...imported.configs]);
    for (const id of subscriptionIds) {
      const item = bundle.subscriptions.find((value) => value.id === id);
      if (!item) continue;
      const next = clone(item);
      if (next.configuration && renamed[next.configuration]) next.configuration = renamed[next.configuration];
      if (!knownConfigs.has(next.configuration)) {
        warnings.push('Subscription "' + item.name + '" was skipped because its configuration "' + next.configuration + '" does not exist.');
        continue;
      }
      if (existing.has(next.id)) next.id = require("crypto").randomUUID();
      subscriptions.add(next);
      imported.subscriptions += 1;
    }
  }
  return { ok: true, imported, warnings };
}

module.exports = { isScriptSetting, listScripts, BUNDLE_KIND, LEGACY_BUNDLE_KIND, BUNDLE_VERSION, PATH_RENDERERS, isPathSetting, toPortablePath, fromPortablePath, validateBundle, readBundle, exportBundle, applyBundle };
