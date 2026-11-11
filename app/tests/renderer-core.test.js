"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { createStore } = require("../src/renderer/core/store");
const { createDom, esc } = require("../src/renderer/core/dom");
const { createBatcher } = require("../src/renderer/core/events");
const { createApi } = require("../src/renderer/core/api");

// 足够测试 h() 的最小文档实现：只记录结构，不解析 HTML。
function fakeDocument() {
  class Node {
    constructor(tag) { this.tagName = tag; this.children = []; this.attributes = {}; this.dataset = {}; this.style = {}; this.listeners = {}; this.className = ""; }
    appendChild(child) { this.children.push(child); return child; }
    setAttribute(name, value) { this.attributes[name] = value; }
    addEventListener(type, fn) { this.listeners[type] = fn; }
    get textContent() { return this._text ?? this.children.map((child) => child.textContent).join(""); }
    set textContent(value) { this.children = []; this._text = value; }
  }
  return {
    createElement: (tag) => new Node(tag),
    createTextNode: (text) => ({ nodeType: 3, textContent: text }),
  };
}

test("store notifies only when the selected value changes", () => {
  const store = createStore({ view: "downloads", count: 0 });
  const seen = [];
  const off = store.subscribe((s) => s.view, (next, prev) => seen.push([next, prev]));
  store.set({ count: 1 });
  store.set({ view: "library" });
  store.set((s) => ({ count: s.count + 1 }));
  assert.deepEqual(seen, [["library", "downloads"]]);
  assert.equal(store.get().count, 2);
  off();
  store.set({ view: "settings" });
  assert.equal(seen.length, 1);
});

test("a throwing subscriber does not stop the others", () => {
  const store = createStore({ a: 1 });
  let reached = false;
  const original = console.error;
  console.error = () => {};
  try {
    store.subscribe((s) => s.a, () => { throw new Error("boom"); });
    store.subscribe((s) => s.a, () => { reached = true; });
    store.set({ a: 2 });
  } finally { console.error = original; }
  assert.equal(reached, true);
});

test("h() puts text into text nodes instead of parsing markup", () => {
  const { h } = createDom(fakeDocument());
  const clicks = [];
  const node = h("button", { class: ["btn", false, "primary"], "aria-label": "关闭", disabled: true, dataset: { id: "7" }, onclick: () => clicks.push(1) }, "<img src=x onerror=alert(1)>", 3, null, [h("span", { text: "子" })]);
  assert.equal(node.className, "btn primary");
  assert.equal(node.attributes["aria-label"], "关闭");
  assert.equal(node.disabled, true);
  assert.equal(node.dataset.id, "7");
  assert.equal(node.children[0].nodeType, 3);
  assert.equal(node.children[0].textContent, "<img src=x onerror=alert(1)>");
  assert.equal(node.textContent, "<img src=x onerror=alert(1)>3子");
  node.listeners.click();
  assert.deepEqual(clicks, [1]);
});

test("esc() escapes every HTML-significant character", () => {
  assert.equal(esc(`<a href="x" title='y'>&</a>`), "&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;");
  assert.equal(esc(null), "");
});

test("batcher keeps only the latest value per key within one frame", () => {
  const frames = [];
  const flushed = [];
  const batcher = createBatcher((batch) => flushed.push([...batch]), (fn) => frames.push(fn));
  batcher.push("a", 1);
  batcher.push("b", 1);
  batcher.push("a", 2);
  batcher.push("", 9);
  assert.equal(frames.length, 1);
  frames[0]();
  assert.deepEqual(flushed, [[["a", 2], ["b", 1]]]);
  batcher.push("a", 3);
  assert.equal(frames.length, 2);
});

test("api.call unwraps {ok,data,error} results and passes legacy values through", async () => {
  const errors = [];
  const target = {
    newOk: async () => ({ ok: true, data: { saved: 1 } }),
    newFail: async () => ({ ok: false, error: { code: "CONFIG_INVALID", message: "配置无效", hint: "检查名称" } }),
    legacy: async () => ["a", "b"],
    throws: async () => { throw new Error("Error invoking remote method 'x': Error: 真实原因"); },
  };
  const api = createApi({ target, cleanError: (e) => String(e.message).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, ""), onError: (e) => errors.push(e.code || e.message) });
  assert.deepEqual(await api.call("newOk"), { saved: 1 });
  assert.deepEqual(await api.call("legacy"), ["a", "b"]);
  await assert.rejects(api.call("newFail"), (e) => e.code === "CONFIG_INVALID" && e.hint === "检查名称");
  await assert.rejects(api.call("throws"), /^Error: 真实原因$/);
  assert.equal(await api.tryCall("missing", "fallback"), "fallback");
  assert.deepEqual(errors, ["CONFIG_INVALID", "真实原因"]);
});

test("index.html loads the core modules before app.js", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "index.html"), "utf8");
  const order = [...html.matchAll(/<script[^>]*src="\.\/([^"]+)"/g)].map((m) => m[1]);
  for (const name of ["core/dom.js", "core/store.js", "core/events.js", "core/api.js"]) {
    assert.ok(order.includes(name), "missing " + name);
    assert.ok(order.indexOf(name) < order.indexOf("app.js"), name + " must load before app.js");
  }
});