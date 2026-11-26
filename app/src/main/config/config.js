"use strict";

const fs = require("fs");
const path = require("path");
const DEFAULT_CONFIG = JSON.parse(
  fs.readFileSync(path.join(__dirname, "..", "..", "shared", "default-config.json"), "utf8"),
);

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function trueUpConfiguration(saved = {}) {
  const result = clone(saved);
  for (const [groupName, defaults] of Object.entries(DEFAULT_CONFIG)) {
    if (!result[groupName]) result[groupName] = clone(defaults);
    else {
      for (const [key, item] of Object.entries(defaults)) {
        const previous = result[groupName][key];
        result[groupName][key] = { ...clone(item), value: previous?.value ?? item.value };
        if (previous?.extra_value !== undefined) {
          result[groupName][key].extra_value = previous.extra_value;
        }
      }
      for (const key of Object.keys(result[groupName])) {
        if (!defaults[key]) delete result[groupName][key];
      }
    }
  }
  for (const key of Object.keys(result)) {
    if (!DEFAULT_CONFIG[key]) delete result[key];
  }
  return result;
}

function applyGlobals(configuration, globalStorage) {
  const result = clone(configuration);
  for (const [groupName, group] of Object.entries(result)) {
    for (const [key, item] of Object.entries(group)) {
      if (!item.is_global) continue;
      const storageKey = groupName + "." + key;
      if (!globalStorage.has(storageKey)) continue;
      const stored = globalStorage.get(storageKey);
      if (item.renderer === "boolean") item.value = stored === "true";
      else if (item.renderer === "number") item.value = Number.parseFloat(stored);
      else item.value = stored;
    }
  }
  return result;
}

module.exports = { DEFAULT_CONFIG, clone, trueUpConfiguration, applyGlobals };
