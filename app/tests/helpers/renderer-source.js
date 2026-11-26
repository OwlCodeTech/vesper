"use strict";

// 渲染端按页面拆分在 src/renderer/pages/ 下；契约测试读取 index.html 中按顺序加载的全部经典脚本的合并文本。
const fs = require("fs");
const path = require("path");

const RENDERER_DIR = path.join(__dirname, "..", "..", "src", "renderer");

function rendererScripts() {
  const html = fs.readFileSync(path.join(RENDERER_DIR, "index.html"), "utf8");
  return [...html.matchAll(/<script[^>]*src="\.\/([^"]+)"/g)].map((match) => match[1]);
}

function rendererSource() {
  return rendererScripts().map((name) => fs.readFileSync(path.join(RENDERER_DIR, name), "utf8")).join("\n");
}

module.exports = { rendererSource, rendererScripts, RENDERER_DIR };