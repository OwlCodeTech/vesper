"use strict";

// 各页面共用的界面辅助：DOM、提示、对话框、格式化、事件式接口适配。

/* 页面注册表：pages/<name>.js 各自登记 { mount(), onShow() }，由 app.js 统一挂载和切换。 */
window.VesperPages = {};

/* 共享状态：各页面通过 state 读写，按页面分键 */
const state = {
  config: null,
  configs: ["default-configuration"],
  downloads: {},
  dlFilter: "all",
  dlSearch: "",
  preview: null,
  batch: { text: "", urls: [], results: [], busy: false, cancelled: false },
  lib: {
    items: [], page: 1, pageSize: 100, total: 0,
    search: "", type: "all", source: "all", group: "none", tag: "", category: "", favOnly: false, missingOnly: false,
    sort: "createdAt", dir: "DESC", view: "grid", loading: false, loadError: "", groups: null, groupTotal: 0, requestId: 0,
    selecting: false, selected: new Set(), censorAge: false, highlightSearch: false, cardHover: false, recentShelf: false,
  },
  detailHash: null,
  tool: { name: "convert", file: null, item: null, overlay: null, activeHash: null, running: false, output: null },
  subscriptions: [],
  subSearch: "",
  subFilter: "all",
  serverPort: null,
};

/* 工具：DOM 辅助来自 core/dom.js */
const { el, esc, h } = window.VesperDom;
function highlightText(value, query) {
  const escaped = esc(value);
  const terms = String(query || "")
    .split(/\s+/)
    .filter((term) => term && !term.includes(":"))
    .map((term) => term.replace(/[.*+?^$()|[\]\\]/g, "\\$&"));
  if (!terms.length) return escaped;
  return escaped.replace(new RegExp("(" + terms.join("|") + ")", "gi"), "<mark>$1</mark>");
}
// 去掉 Electron 给 IPC 错误加的前缀，只保留可读原因。
const cleanError = (error) => window.VesperErrors.cleanError(error);

// 应用内输入对话框。Electron 不支持 window.prompt()，调用会直接抛错。
// 返回 Promise：确认时得到去掉首尾空格的文字，取消时得到 null。
function promptDialog({ title, label, value = "", ok = "确定", validate = () => "" }) {
  return new Promise((resolve) => {
    const overlay = el('<div class="lib-modal prompt-dialog" role="dialog" aria-modal="true"><div class="lib-modal-box"><h3></h3><label></label><input type="text" /><div class="field-error" aria-live="polite"></div><div class="lib-modal-actions"><button data-act="cancel">取消</button><button data-act="ok" class="primary"></button></div></div></div>');
    overlay.querySelector("h3").textContent = title;
    overlay.querySelector("label").textContent = label;
    overlay.querySelector('[data-act="ok"]').textContent = ok;
    const input = overlay.querySelector("input");
    const error = overlay.querySelector(".field-error");
    input.value = value;
    const close = (result) => { overlay.remove(); resolve(result); };
    const submit = () => {
      const text = input.value.trim();
      const message = validate(text);
      if (message) { error.textContent = message; input.focus(); return; }
      close(text);
    };
    overlay.querySelector('[data-act="cancel"]').onclick = () => close(null);
    overlay.querySelector('[data-act="ok"]').onclick = submit;
    overlay.addEventListener("click", (event) => { if (event.target === overlay) close(null); });
    overlay.addEventListener("keydown", (event) => {
      if (event.key === "Enter") { event.preventDefault(); submit(); }
      if (event.key === "Escape") { event.preventDefault(); close(null); }
      event.stopPropagation();
    });
    input.addEventListener("input", () => { error.textContent = ""; });
    document.body.append(overlay);
    input.focus();
    input.select();
  });
}

// 与主进程 ConfigStore.validateName 的规则保持一致，提前在界面上提示。
function validateConfigName(existing, current = "") {
  return (name) => {
    if (!name) return "请输入名称";
    if (name === "default-configuration") return "不能使用默认配置的名称";
    if (name.length > 100) return "名称不能超过 100 个字符";
    if (/[\\/:*?"<>|]/.test(name)) return '名称不能包含 \\ / : * ? " < > |';
    if (name !== current && existing.includes(name)) return "已有同名配置";
    return "";
  };
}

function toast(message, ms = 2400) {
  if (window.VesperUI?.showToast) {
    const type = ms >= 3500 || /失败|错误/.test(String(message || "")) ? "error" : "info";
    window.VesperUI.showToast(message, { type, duration: ms });
    return;
  }
  let box = document.getElementById("lib-toast");
  if (!box) { box = el('<div id="lib-toast" class="lib-toast"></div>'); document.body.append(box); }
  box.textContent = message;
  box.classList.remove("hidden");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => box.classList.add("hidden"), ms);
}
function fmtDuration(seconds) {
  const n = Number(seconds);
  if (!n || n < 0) return "";
  const h = Math.floor(n / 3600), m = Math.floor((n % 3600) / 60), s = Math.floor(n % 60);
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}
function fmtSize(bytes) {
  const n = Number(bytes);
  if (!n || n <= 0) return "";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let v = n, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return v.toFixed(i === 0 ? 0 : 1) + " " + units[i];
}
function fileUrl(p) {
  if (!p) return "";
  if (/^https?:/i.test(p)) return p;
  return "file:///" + encodeURI(String(p).replace(/\\/g, "/")).replace(/#/g, "%23").replace(/\?/g, "%3F");
}
const mediaKind = (filename) => window.MediaKind.mediaKind(filename);
function thumbUrl(item) {
  if (item.base64thumb) return item.base64thumb.startsWith("data:") ? item.base64thumb : "data:image/jpeg;base64," + item.base64thumb;
  if (mediaKind(item.filename) === "image" && item.filename) return fileUrl(item.filename);
  if (item.thumbnail && !/^https?:/i.test(item.thumbnail)) return fileUrl(item.thumbnail);
  return "";
}

/* 事件式接口的 Promise 适配：先订阅、再请求、事件回传时 resolve */
function fetchViaEvent(request, subscribe, unsubscribe, pick, extraSubscribes = []) {
  return new Promise((resolve) => {
    let settled = false;
    const cleanups = [unsubscribe];
    for (const item of extraSubscribes) cleanups.push(item.unsubscribe);
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      for (const cleanup of cleanups) { try { cleanup?.(); } catch {} }
      resolve(value);
    };
    subscribe((...args) => finish(pick ? pick(...args) : null));
    for (const item of extraSubscribes) item.subscribe((...args) => finish(item.pick(...args)));
    const timer = setTimeout(() => finish(null), 15000);
    try { request(); } catch { finish(null); }
  });
}

function confirmModal({ title, text, ok, danger, onOk }) {
  const modal = document.getElementById("lib-modal");
  modal.classList.remove("hidden");
  modal.replaceChildren();
  const box = el('<div class="lib-modal-box"></div>');
  box.append(el("<h3>" + esc(title) + "</h3>"));
  box.append(el('<div style="font-size:13px;line-height:1.6;white-space:pre-line">' + esc(text) + "</div>"));
  const acts = el('<div class="lib-modal-actions"></div>');
  const cancel = el("<button>取消</button>");
  cancel.onclick = () => modal.classList.add("hidden");
  const okBtn = el("<button" + (danger ? ' class="danger"' : "") + ">" + esc(ok) + "</button>");
  okBtn.onclick = () => { modal.classList.add("hidden"); onOk(); };
  acts.append(cancel, okBtn);
  box.append(acts);
  modal.append(box);
}

// 导入配置包确认框：配置包里带有会在本机执行的命令时，逐条列出，默认不导入。
function bundleImportModal({ count, scripts, onOk }) {
  const modal = document.getElementById("lib-modal");
  modal.classList.remove("hidden");
  modal.replaceChildren();
  const box = el('<div class="lib-modal-box"></div>');
  box.append(el("<h3>导入配置包</h3>"));
  box.append(el('<div style="font-size:13px;line-height:1.6">将导入 ' + count + " 个配置，同名配置会被覆盖。</div>"));
  let check = null;
  if (scripts.length) {
    const warn = el('<div class="bundle-script-warn"><b>注意：这个配置包包含会在本机运行的命令</b><div class="bundle-script-list"></div></div>');
    const list = warn.querySelector(".bundle-script-list");
    for (const script of scripts) {
      const row = el('<div class="bundle-script-item"><div class="bundle-script-title"></div><pre></pre></div>');
      row.querySelector(".bundle-script-title").textContent = script.config + " · " + script.title;
      row.querySelector("pre").textContent = script.value;
      list.append(row);
    }
    box.append(warn);
    const label = el('<label class="bundle-script-check"><input type="checkbox"> 我确认这些命令可信，同时导入脚本</label>');
    check = label.querySelector("input");
    box.append(label);
    box.append(el('<div style="font-size:12px;opacity:.7">不勾选时只导入其他设置，脚本保持本机原样（新配置为空）。</div>'));
  }
  const acts = el('<div class="lib-modal-actions"></div>');
  const cancel = el("<button>取消</button>");
  cancel.onclick = () => modal.classList.add("hidden");
  const okBtn = el("<button>导入</button>");
  okBtn.onclick = () => { modal.classList.add("hidden"); onOk(Boolean(check?.checked)); };
  acts.append(cancel, okBtn);
  box.append(acts);
  modal.append(box);
}

/* 表单读取 */
function value(id) { return document.getElementById(id).value; }
function checked(id) { return document.getElementById(id).checked; }
function setActiveSeg(activeId, otherId) {
  document.getElementById(activeId).classList.add("active");
  document.getElementById(otherId).classList.remove("active");
}
