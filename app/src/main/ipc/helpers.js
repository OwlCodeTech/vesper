"use strict";

const path = require("path");

// 删除失败的常见原因，转换成用户能看懂的提示。
function deleteFailureHint(code) {
  if (code === "EBUSY" || code === "EPERM" || code === "EACCES") return "文件可能正被播放器或其他程序占用，关闭后再试";
  return "";
}

function samePath(a, b) {
  const norm = (value) => path.resolve(String(value || ""));
  return process.platform === "win32" ? norm(a).toLowerCase() === norm(b).toLowerCase() : norm(a) === norm(b);
}

module.exports = { deleteFailureHint, samePath };
