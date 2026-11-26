"use strict";

const fs = require("fs");
const path = require("path");
const os = require("os");
const { exportBundle, readBundle, applyBundle, isPathSetting, fromPortablePath, listScripts } = require("./bundle");
const { atomicWriteFile } = require("../storage/atomic-file");

// 配置包读写网址规则时用到的列表接口：读取时取媒体库数据库中的最新规则，push 时写回数据库。
function createUrlPatternList(library) {
  const items = () => library.getAllURLDetectionPatterns();
  return {
    get length() { return items().length; },
    filter: (...args) => items().filter(...args),
    map: (...args) => items().map(...args),
    some: (...args) => items().some(...args),
    push: (item) => { library.saveURLDetectionPattern(item); return items().length; },
    [Symbol.iterator]: () => items()[Symbol.iterator](),
  };
}

class BundleService {
  constructor(options) {
    this.configStore = options.configStore;
    this.subscriptions = options.subscriptions;
    this.urlPatterns = options.urlPatterns || [];
    this.globalStorage = options.globalStorage || new Map();
    this.appVersion = options.appVersion || "0.1.0";
    this.homeDir = options.homeDir || os.homedir();
  }

  buildManifest(filePath, bundle) {
    const knownConfigs = new Set([...this.configStore.list(), ...Object.keys(bundle.configurations || {})]);
    const existingPatterns = this.urlPatterns || [];
    const existingSubscriptionIds = (this.subscriptions?.all?.() || []).map((item) => item.id);
    const pathIssues = [];
    for (const [name, config] of Object.entries(bundle.configurations || {})) {
      for (const [groupName, group] of Object.entries(config || {})) {
        for (const [key, item] of Object.entries(group || {})) {
          if (!isPathSetting(item)) continue;
          const resolved = fromPortablePath(item.value, this.homeDir);
          if (!fs.existsSync(resolved)) pathIssues.push({ section: groupName, key, title: item.title || key, renderer: item.renderer, value: resolved, defaultValue: "", scope: "config" });
        }
      }
    }
    const globalPathIssues = [];
    for (const [groupName, group] of Object.entries(bundle.globals || {})) {
      for (const [key, value] of Object.entries(group || {})) {
        if (typeof value !== "string" || !value.startsWith("~")) continue;
        const resolved = fromPortablePath(value, this.homeDir);
        if (!fs.existsSync(resolved)) globalPathIssues.push({ section: groupName, key, title: key, renderer: "file", value: resolved, defaultValue: "", scope: "global" });
      }
    }
    return {
      filePath,
      appVersion: bundle.appVersion,
      platform: bundle.platform,
      exportedAt: bundle.exportedAt,
      configurations: Object.keys(bundle.configurations || {}).map((name) => ({
        name,
        clashes: this.configStore.list().includes(name),
        pathIssues: pathIssues.filter((issue) => (bundle.configurations[name] || {})[issue.section]?.[issue.key]),
        scripts: listScripts(bundle.configurations[name]),
      })),
      globals: {
        present: Boolean(bundle.globals),
        count: Object.values(bundle.globals || {}).reduce((sum, group) => sum + Object.keys(group || {}).length, 0),
        pathIssues: globalPathIssues,
      },
      urlPatterns: (bundle.urlPatterns || []).map((pattern, index) => ({
        index,
        label: pattern.label ?? null,
        pattern: pattern.pattern,
        configuration_name: pattern.configuration_name,
        configMissing: !knownConfigs.has(pattern.configuration_name),
        duplicate: existingPatterns.some((item) => item.pattern === pattern.pattern && Boolean(item.is_regex) === Boolean(pattern.is_regex) && item.configuration_name === pattern.configuration_name),
      })),
      subscriptions: (bundle.subscriptions || []).map((item) => ({
        id: item.id,
        name: item.name,
        url: item.url,
        configuration: item.configuration,
        idExists: existingSubscriptionIds.includes(item.id),
        configMissing: !knownConfigs.has(item.configuration),
      })),
    };
  }

  exportables() {
    return {
      configNames: this.configStore.list(),
      globalsCount: this.globalStorage.size,
      urlPatterns: this.urlPatterns.map((item) => ({ id: item.id, label: item.label, pattern: item.pattern, configuration_name: item.configuration_name })),
      subscriptions: this.subscriptions.all().map((item) => ({ id: item.id, name: item.name, url: item.url, configuration: item.configuration })),
    };
  }

  export(options) {
    const bundle = exportBundle({
      configStore: this.configStore,
      configNames: options.configNames || [],
      includeGlobals: Boolean(options.includeGlobals),
      globalStorage: Object.fromEntries(this.globalStorage),
      urlPatterns: this.urlPatterns,
      urlPatternIds: options.urlPatternIds || [],
      subscriptions: this.subscriptions.all(),
      subscriptionIds: options.subscriptionIds || [],
      appVersion: this.appVersion,
      homeDir: this.homeDir,
    });
    atomicWriteFile(options.filePath, JSON.stringify(bundle, null, 2), { encoding: "utf8" });
    return { ok: true, filePath: options.filePath };
  }

  open(filePath) {
    const result = readBundle(filePath);
    if (result.error) return { error: result.error };
    return { manifest: this.buildManifest(filePath, result.bundle) };
  }

  apply(options) {
    const result = readBundle(options.filePath);
    if (result.error) return { error: result.error };
    return applyBundle(result.bundle, {
      configStore: this.configStore,
      configs: options.configs || [],
      includeGlobals: Boolean(options.includeGlobals),
      globalStorage: this.globalStorage,
      urlPatterns: this.urlPatterns,
      urlPatternIndexes: options.urlPatternIndexes || [],
      subscriptions: this.subscriptions,
      subscriptionIds: options.subscriptionIds || [],
      homeDir: this.homeDir,
      globalPathOverrides: options.globalPathOverrides || {},
      includeScripts: options.includeScripts === true,
    });
  }
}

module.exports = { BundleService, createUrlPatternList };
