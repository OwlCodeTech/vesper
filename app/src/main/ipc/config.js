"use strict";

const { ok, fail } = require("./result");

// IPC：下载配置。通道名不可修改，只能新增。
module.exports = function configHandlers({ services }) {
  return {
    "config:load": (event, name = "default-configuration") => {
      const configuration = services.config.load(name);
      event.sender?.send?.("config:loaded", name, configuration);
      services.config.currentName = name;
      return undefined;
    },
    "config:available": () => services.config.list().filter((name) => name !== "default-configuration"),
    // 只读取，不改变“当前配置”；否则一次下载就会让后续的 config:update 写进别的配置文件。
    "config:load-quiet": (_event, name = "default-configuration") => services.config.load(name),
    "config:update": (event, configuration, name) => {
      services.config.update(configuration, event, name);
      return undefined;
    },
    "config:save": (_event, name, configuration) => {
      if (!name || typeof name !== "string") return fail("INVALID_NAME", "配置名称无效");
      try {
        if (name !== "default-configuration") services.config.validateName?.(name);
        const saved = services.config.save(name, configuration);
        for (const win of services.browserWindows?.getAllWindows?.() || []) {
          try { if (!win.isDestroyed?.()) win.webContents?.send?.("config:updated", saved, name); } catch {}
        }
        return ok({ name, configuration: saved });
      } catch (error) {
        return fail("CONFIG_SAVE_FAILED", String(error?.message || error));
      }
    },
    "config:delete": (_event, name) => services.config.delete(name),
    "config:duplicate": (_event, from, to) => services.config.duplicateConfig(from, to),
    "config:rename": (_event, from, to) => services.config.renameConfig(from, to),
  };
};
