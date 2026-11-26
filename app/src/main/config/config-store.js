"use strict";

const fs = require("fs");
const path = require("path");
const { clone, trueUpConfiguration } = require("./config");

const CONFIG_ENCRYPTION_KEY = "038f7b1b-4b7b-4b7b-8b7b-da9dje9aldk";

function loadConfClass() {
  try { return require("conf").default; } catch { return null; }
}

class ConfigStore {
  constructor(baseDir, options = {}) {
    this.baseDir = baseDir;
    this.currentName = "default-configuration";
    this.cache = new Map();
    this.encryptionKey = options.encryptionKey ?? CONFIG_ENCRYPTION_KEY;
    this.Conf = options.Conf || loadConfClass();
    fs.mkdirSync(baseDir, { recursive: true });
  }

  fileFor(name) {
    const safe = String(name).replace(/[^a-zA-Z0-9._-]/g, "_");
    return path.join(this.baseDir, safe + ".stacfg");
  }

  // conf 按原始名称写文件，旧的回退逻辑按清洗后的名称写文件；删除和判断存在时两者都要看。
  filesFor(name) {
    return [...new Set([path.join(this.baseDir, String(name) + ".stacfg"), this.fileFor(name)])];
  }

  openStore(name) {
    if (!this.Conf) return null;
    return new this.Conf({
      cwd: this.baseDir,
      configName: String(name),
      fileExtension: "stacfg",
      encryptionKey: this.encryptionKey,
    });
  }

  readLegacy(file) {
    try {
      const raw = fs.readFileSync(file);
      if (raw.subarray(0, 1).toString() === "{") return JSON.parse(raw.toString("utf8"));
    } catch {}
    return null;
  }

  load(name = "default-configuration") {
    if (this.cache.has(name)) return this.cache.get(name);
    let saved = {};
    const file = this.fileFor(name);
    try {
      const store = this.openStore(name);
      if (store) {
        const stored = store.get("configuration");
        if (stored && typeof stored === "object") saved = stored;
      }
    } catch {}
    if (!Object.keys(saved).length) {
      const legacy = this.readLegacy(file);
      if (legacy && typeof legacy === "object") saved = legacy;
    }
    const value = trueUpConfiguration(saved);
    this.cache.set(name, value);
    if (!this.filesFor(name).some((candidate) => fs.existsSync(candidate))) {
      try { this.save(name, value); } catch {}
    }
    return value;
  }

  save(name, configuration) {
    const file = this.fileFor(name);
    const text = JSON.stringify(configuration);
    // 先用临时文件，再原子替换；失败时不谎报成功，也不留下半写文件。
    let written = false;
    let storeError = null;
    try {
      const store = this.openStore(name);
      if (store) {
        store.set("configuration", configuration);
        written = true;
      }
    } catch (error) {
      storeError = error;
    }
    if (!written) {
      const temp = file + ".tmp";
      try {
        fs.mkdirSync(this.baseDir, { recursive: true });
        fs.writeFileSync(temp, text, "utf8");
        fs.renameSync(temp, file);
      } catch (error) {
        try { fs.rmSync(temp, { force: true }); } catch {}
        throw new Error("配置保存失败：" + (error.message || storeError?.message || "unknown"));
      }
    }
    this.cache.set(name, configuration);
    return configuration;
  }

  update(configuration, event, name) {
    // 调用方传了配置名时写入该配置；否则沿用最近一次 config:load 选中的配置。
    this.save(name || this.currentName, configuration);
    if (event?.sender?.getAllWindows) {
      const windows = event.sender.getAllWindows() || [];
      for (const win of windows) win.webContents?.send("config:updated", configuration);
    } else {
      event?.sender?.send?.("config:updated", configuration);
    }
    return configuration;
  }

  list() {
    return fs
      .readdirSync(this.baseDir)
      .filter((name) => name.endsWith(".stacfg"))
      .map((name) => name.slice(0, -".stacfg".length))
      .concat("default-configuration")
      .filter((name, index, all) => all.indexOf(name) === index)
      .sort();
  }

  delete(name) {
    if (name === "default-configuration") return this.load();
    for (const file of this.filesFor(name)) {
      if (fs.existsSync(file)) fs.unlinkSync(file);
    }
    this.cache.delete(name);
    return this.load();
  }

  validateName(name) {
    const value = String(name ?? "").trim();
    if (!value) throw new Error("配置名称不能为空");
    if (value === "default-configuration") throw new Error("默认配置名不能作为新配置名称");
    if (value.length > 100) throw new Error("配置名称不能超过 100 个字符");
    if (/[\\/:*?"<>|]/.test(value)) throw new Error("配置名称不能包含 \\ / : * ? \" < > |");
    return value;
  }

  duplicate(from, to) {
    to = this.validateName(to);
    if (!this.list().includes(from)) throw new Error("源配置不存在：" + from);
    if (this.list().includes(to)) return false;
    const config = clone(this.load(from));
    this.save(to, config);
    return true;
  }

  rename(from, to) {
    if (from === "default-configuration") throw new Error("默认配置不能重命名");
    if (!this.list().includes(from)) throw new Error("源配置不存在：" + from);
    to = this.validateName(to);
    if (to === from) return true;
    if (this.list().includes(to)) throw new Error("目标配置已存在：" + to);
    const config = this.load(from);
    this.save(to, config);
    if (from !== "default-configuration") this.delete(from);
    return true;
  }

  duplicateConfig(from, to) {
    return this.duplicate(from, to);
  }

  renameConfig(from, to) {
    return this.rename(from, to);
  }
}

module.exports = { ConfigStore, CONFIG_ENCRYPTION_KEY };
