"use strict";

// 测试产生的报告写到系统临时目录，避免 npm test 改动仓库里被跟踪的 reports/*.json。
// 需要把报告写回仓库时设置 VESPER_TEST_REPORT_DIR。
const fs = require("fs");
const os = require("os");
const path = require("path");

function reportPath(name) {
  const dir = process.env.VESPER_TEST_REPORT_DIR || path.join(os.tmpdir(), "vesper-test-reports");
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, name);
}

module.exports = { reportPath };
