"use strict";

const fs = require("fs");
const path = require("path");

const DEFAULT_CONFIG = JSON.parse(
  fs.readFileSync(path.join(__dirname, "..", "..", "shared", "default-config.json"), "utf8"),
);

function uniq(values) {
  return [...new Set(values)];
}

function isEmpty(value) {
  return value === undefined || value === null || value === "";
}

function isFalseySelection(value, item) {
  if (Object.prototype.hasOwnProperty.call(item, "ignore_value") && value === item.ignore_value) return true;
  if (value === false || value === "Disabled" || value === "None") return true;
  if (Array.isArray(value) && value.length === 0) return true;
  return false;
}

function addArgumentPair(target, argument, value, concatExtra, valuePrefix, extraValue) {
  if (isEmpty(argument)) return;
  target.push(argument);
  if (concatExtra) {
    const base = String(value);
    const extra = String(extraValue ?? "");
    const alreadyIncludesTemplate = extra && base.endsWith(extra);
    if (alreadyIncludesTemplate) {
      target.push(String(valuePrefix ?? "") + base);
    } else {
      const needsSeparator = base && !/[\\/]$/.test(base) && extra && !/^[\\/]/.test(extra);
      target.push(String(valuePrefix ?? "") + base + (needsSeparator ? require("path").sep : "") + extra);
    }
  } else {
    target.push(String(value));
  }
}

function buildArgs(configuration = DEFAULT_CONFIG) {
  const args = [];
  const metadataArgs = [];
  const prescript = [];
  const postscript = [];
  let splitIntoThreads = false;

  for (const [groupName, group] of Object.entries(configuration)) {
    for (const [key, item] of Object.entries(group)) {
      const value = item.value;
      if (item.is_global) continue;
      if (item.command === "prescript") {
        prescript.push(...(Array.isArray(value) ? value : []));
        continue;
      }
      if (item.command === "postscript") {
        postscript.push(...(Array.isArray(value) ? value : []));
        continue;
      }
      if (item.command === "pre-yt-dlp") {
        if (key === "split-into-threads" && value) splitIntoThreads = true;
        continue;
      }
      if (item.command !== "yt-dlp") continue;

      let enabled = true;
      if (item.requires_config) {
        const [rawGroup, requiredKey] = item.requires_config.split(".");
        const requiredGroup = rawGroup.replace(/(^\w{1})|(\s+\w{1})/g, (match) => match.toUpperCase());
        const requiredValue = configuration[requiredGroup]?.[requiredKey]?.value;
        if (requiredValue !== item.requires_config_value) enabled = false;
        if (item.ignore_value !== undefined && requiredValue === item.ignore_value) enabled = false;
      }
      if (Object.prototype.hasOwnProperty.call(item, "ignore_value") && value === item.ignore_value) enabled = false;
      if (!enabled || isFalseySelection(value, item)) continue;

      if (item.is_boolean_flag) {
        args.push(item.argument);
        if (item.include_in_metadata_fetch) metadataArgs.push(item.argument);
        continue;
      }
      if (item.include_in_metadata_fetch) {
        if (!isEmpty(item.argument)) metadataArgs.push(item.argument, String(value));
      }
      if (item.renderer === "custom-args") {
        for (const piece of String(value).split(",,")) {
          if (piece.trim() !== "") args.push(piece);
        }
        continue;
      }
      if (Array.isArray(value)) {
        for (const entry of value) {
          const entryValue = entry?.value ?? entry;
          if (item.renderer === "multi-args-input") {
            args.push(item.argument, String(item.value_prefix ?? "") + String(entryValue));
            continue;
          }
          addArgumentPair(
            args,
            item.argument,
            entryValue,
            item.concat_extra_value,
            item.value_prefix,
            item.extra_value,
          );
        }
      } else {
        addArgumentPair(
          args,
          item.argument,
          value,
          item.concat_extra_value,
          item.value_prefix,
          item.extra_value,
        );
      }
    }
  }

  return {
    args,
    metadata_args: metadataArgs,
    prescript,
    postscript,
    split_into_threads: splitIntoThreads,
  };
}

function applySectionTemplate(outputTemplate, args) {
  if (!args.includes("--download-sections")) return outputTemplate;
  const marker = ".%(ext)s";
  const index = outputTemplate.lastIndexOf(marker);
  if (index < 0) return outputTemplate;
  return outputTemplate.slice(0, index) + " (%(section_start)s-%(section_end)s)" + outputTemplate.slice(index);
}

module.exports = { DEFAULT_CONFIG, buildArgs, applySectionTemplate, isFalseySelection };
