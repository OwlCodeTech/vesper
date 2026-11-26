"use strict";

function readEnv(name, fallback) {
  return process.env["VESPER_" + name] || process.env["STACHER_" + name] || fallback;
}

function readDataDirEnv(envObj = process.env) {
  return envObj.VESPER_DATA || envObj.STACHER_REVERSE_DATA || "";
}

module.exports = { readEnv, readDataDirEnv };
