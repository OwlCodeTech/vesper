"use strict";

// 安全创建元素：文本一律走 textContent，不经过 innerHTML。
(function () {
const BOOLEAN_PROPS = new Set(["disabled", "checked", "hidden", "selected", "multiple", "readOnly", "required", "autofocus"]);

function createDom(doc) {
  function append(node, child) {
    if (child === null || child === undefined || child === false) return;
    if (Array.isArray(child)) { for (const part of child) append(node, part); return; }
    if (typeof child === "string" || typeof child === "number") { node.appendChild(doc.createTextNode(String(child))); return; }
    node.appendChild(child);
  }

  // h("button", { class: "primary", onclick: fn, "aria-label": "关闭" }, "文字", otherNode)
  function h(tag, props, ...children) {
    const node = doc.createElement(tag);
    for (const [key, value] of Object.entries(props || {})) {
      if (value === null || value === undefined || value === false) continue;
      if (key === "class" || key === "className") node.className = Array.isArray(value) ? value.filter(Boolean).join(" ") : String(value);
      else if (key === "text") node.textContent = String(value);
      else if (key === "dataset") Object.assign(node.dataset, value);
      else if (key === "style" && typeof value === "object") Object.assign(node.style, value);
      else if (key.startsWith("on") && typeof value === "function") node.addEventListener(key.slice(2).toLowerCase(), value);
      else if (BOOLEAN_PROPS.has(key)) node[key] = Boolean(value);
      else if (key === "value") node.value = String(value);
      else node.setAttribute(key, value === true ? "" : String(value));
    }
    append(node, children);
    return node;
  }

  // 兼容旧代码：从可信的模板字符串生成元素。插入的变量必须先经过 esc()。
  function el(html) {
    const template = doc.createElement("template");
    template.innerHTML = String(html).trim();
    return template.content.firstElementChild;
  }

  return { h, el };
}

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

const api = { createDom, esc };
if (typeof module !== "undefined" && module.exports) module.exports = api;
if (typeof window !== "undefined") window.VesperDom = { ...api, ...createDom(window.document) };
})();