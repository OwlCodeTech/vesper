"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

// 页面里的经典脚本共用一个全局作用域：任何两个文件在顶层声明同名 const/let/class 都会让页面报 SyntaxError。
test("classic renderer scripts do not redeclare each other's top-level names", () => {
  const dir = path.join(__dirname, "..", "src", "renderer");
  const html = fs.readFileSync(path.join(dir, "index.html"), "utf8");
  const scripts = [...html.matchAll(/<script(?![^>]*type="module")[^>]*src="\.\/([^"]+)"/g)].map((match) => match[1]);
  assert.ok(scripts.includes("app.js"));
  const owners = new Map();
  for (const name of scripts) {
    // 包在顶层 (function () { ... })(); 里的声明不进入全局作用域。
    const source = fs.readFileSync(path.join(dir, name), "utf8").replace(/^\(function \(\) \{[\s\S]*?^\}\)\(\);/gm, "");
    // 只看顶层（行首无缩进）的声明。
    for (const match of source.matchAll(/^(?:const|let|class|function)\s+([A-Za-z_$][\w$]*)/gm)) {
      const id = match[1];
      const previous = owners.get(id);
      assert.ok(!previous || previous === name, "top-level name '" + id + "' is declared in both " + previous + " and " + name);
      owners.set(id, name);
    }
  }
});