"use strict";

/* 状态 */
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

/* 工具 */
function el(html) {
  const template = document.createElement("template");
  template.innerHTML = html.trim();
  return template.content.firstElementChild;
}
function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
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
function cleanError(error) {
  return String(error?.message || error).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, "");
}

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

/* ---------- 导航 ---------- */
function showView(name) {
  for (const view of document.querySelectorAll(".view")) view.classList.toggle("active", view.id === name);
  for (const button of document.querySelectorAll("#main-nav button, .topbar-actions button[data-view]")) {
    button.classList.toggle("active", button.dataset.view === name);
  }
  try { localStorage.setItem("vesper-last-view", name); window.API.setItem("vesper-last-view", name); } catch {}
  if (name === "library") loadLibrary();
  if (name === "subscriptions") loadSubscriptions();
  if (name === "settings") loadSettings();
}

/* ---------- 资料库数据层 ---------- */
async function fetchLibraryPage() {
  const q = state.lib;
  if (q.group !== "none") {
    const grouped = await window.API.getLibraryGrouped(
      null, q.group, q.page, 20, q.search,
      q.tag ? [q.tag] : [], q.category ? [q.category] : [],
      q.sort, q.dir,
      { favorite: q.favOnly, missing: q.missingOnly, source: q.source === "all" ? null : q.source, kind: q.type },
    );
    const groups = Array.isArray(grouped?.groups) ? grouped.groups : [];
    q.groups = groups;
    q.groupTotal = Number(grouped?.total_groups) || groups.length;
    q.groupPages = Number(grouped?.total_pages) || Math.max(1, Math.ceil(q.groupTotal / 20));
    q.total = Number(grouped?.total_items) || groups.reduce((sum, group) => sum + (Number(group.count) || 0), 0);
    q.items = groups.flatMap((group) => Array.isArray(group.items) ? group.items : []);
    return;
  }
  q.groups = null;
  const result = await fetchViaEvent(
    () => window.API.getLibrary({
      configuration: null, page: q.page, pageSize: q.pageSize, search: q.search,
      tags: q.tag ? [q.tag] : [], categories: q.category ? [q.category] : [],
      sort: q.sort, direction: q.dir,
      filters: { favorite: q.favOnly, missing: q.missingOnly, source: q.source === "all" ? null : q.source, kind: q.type },
    }),
    (h) => window.API.onLibraryDataFetched(h),
    () => window.API.removeLibraryDataFetched(),
    (_page, _size, data) => data,
  );
  q.total = (result && (result.total_count ?? result.total)) || 0;
  q.items = (result && (result.items || result.results)) || [];
}

async function loadLibraryFacets() {
  try {
    const [tags, categories] = await Promise.all([window.API.getAllTags(), window.API.getAllCategories()]);
    const tagSelect = document.getElementById("lib-tag");
    const catSelect = document.getElementById("lib-cat");
    const currentTag = tagSelect.value, currentCat = catSelect.value;
    tagSelect.replaceChildren(new Option("全部标签", ""));
    catSelect.replaceChildren(new Option("全部分类", ""));
    for (const tag of tags || []) tagSelect.append(new Option(tag, tag));
    for (const cat of categories || []) catSelect.append(new Option(cat, cat));
    tagSelect.value = currentTag || "";
    catSelect.value = currentCat || "";
  } catch (error) {
    console.warn("facets failed", error);
  }
}

/* ---------- 资料库渲染 ---------- */
function renderLibrary() {
  const q = state.lib;
  const list = document.getElementById("library-list");
  const empty = document.getElementById("lib-empty");
  list.className = "lib-grid" + (q.view === "list" ? " lib-list-mode" : "");
  list.replaceChildren();
  const visible = q.items.filter((item) => q.type === "all" || mediaKind(item.filename) === q.type);
  let playlistTitles = null;
  if (q.group === "playlist") {
    playlistTitles = {};
    for (const item of state.lib.items) {
      if (!item?.parentHash || item.parentHash === item.hash) continue;
      const title = [item.playlist_title, item.playlistTitle, item.title].find((value) => value && value !== "NA");
      if (title && !playlistTitles[item.parentHash]) playlistTitles[item.parentHash] = title;
    }
  }
  const groups = q.group === "none" ? null : (q.groups || window.LibraryGroups.groupItems(visible, q.group, new Date(), playlistTitles));
  const entries = groups ? groups.flatMap((group) => [{ header: group }, ...group.items.map((item) => ({ item }))]) : visible.map((item) => ({ item }));
  if (!visible.length) {
    empty.classList.remove("hidden");
    empty.textContent = q.loading ? "正在读取媒体库…" : q.loadError ? "读取媒体库失败：" + q.loadError : "没有符合条件的媒体。";
    document.getElementById("lib-stats").textContent = "";
    document.getElementById("lib-prev").disabled = true;
    document.getElementById("lib-next").disabled = true;
  } else {
    empty.classList.add("hidden");
    document.getElementById("lib-stats").textContent = `共 ${q.total} 项` + (groups ? ` · ${q.groupTotal || q.groups?.length || groups.length} 组` : "") + ` · 第 ${q.page} 页`;
    document.getElementById("lib-prev").disabled = q.page <= 1;
    document.getElementById("lib-next").disabled = q.group === "none" ? q.page * q.pageSize >= q.total : q.page >= (q.groupPages || 1);
  }
  for (const entry of entries) {
    if (entry.header) {
      list.append(el('<div class="lib-group-head"><strong>' + esc(entry.header.label) + '</strong><span>' + entry.header.count + ' 项</span></div>'));
      continue;
    }
    const item = entry.item;
    const kind = mediaKind(item.filename);
    const card = el('<article class="lib-card' + (item.file_missing ? " missing" : "") + (q.selected.has(item.hash) ? " selected" : "") + (item.source_hash ? " derived" : "") + '" tabindex="0"></article>');
    if (q.selecting) {
      const check = el('<input type="checkbox" class="lib-select" aria-label="选择" />');
      check.checked = q.selected.has(item.hash);
      check.onclick = (event) => { event.stopPropagation(); toggleSelect(item.hash, check.checked); };
      card.append(check);
    }
    const thumb = el('<div class="lib-thumb"></div>');
    const url = thumbUrl(item);
    const censored = q.censorAge && Number(item.age_limit) > 0;
    if (censored) {
      thumb.classList.add("censored");
      thumb.textContent = "18+";
    } else if (url) {
      thumb.style.backgroundImage = 'url("' + url + '")';
    } else {
      thumb.textContent = kind === "audio" ? "♪" : kind === "image" ? "🖼" : "▶";
    }
    if (item.duration) thumb.append(el('<span class="lib-dur">' + esc(fmtDuration(item.duration)) + "</span>"));
    if (item.file_missing) thumb.append(el('<span class="lib-missing-badge">文件缺失</span>'));
    if (q.cardHover && kind === "video" && !censored && !item.file_missing) {
      let sprite = null;
      let timer = null;
      let frame = 0;
      const restore = () => {
        if (timer) clearInterval(timer);
        timer = null;
        thumb.style.backgroundSize = "";
        thumb.style.backgroundPosition = "";
        if (url) thumb.style.backgroundImage = 'url("' + url + '")';
        else { thumb.style.backgroundImage = ""; thumb.textContent = "▶"; }
      };
      card.addEventListener("mouseenter", async () => {
        if (!sprite) sprite = await window.API.fetchSpritesheet(item.hash).catch(() => null);
        if (!sprite || !sprite.spritesheet || !sprite.columns || !sprite.rows) return;
        const columns = Number(sprite.columns);
        const rows = Number(sprite.rows);
        const frames = Math.max(1, columns * rows);
        const applyFrame = () => {
          const column = frame % columns;
          const row = Math.floor(frame / columns) % rows;
          thumb.style.backgroundImage = 'url("' + sprite.spritesheet + '")';
          thumb.style.backgroundSize = (columns * 100) + "% " + (rows * 100) + "%";
          thumb.style.backgroundPosition = (columns > 1 ? (column / (columns - 1)) * 100 : 0) + "% " + (rows > 1 ? (row / (rows - 1)) * 100 : 0) + "%";
        };
        frame = 0;
        applyFrame();
        const delay = Math.max(120, Math.min(800, Number(sprite.interval || 0.5) * 1000));
        if (timer) clearInterval(timer);
        timer = setInterval(() => { frame = (frame + 1) % frames; applyFrame(); }, delay);
      });
      card.addEventListener("mouseleave", restore);
    }
    card.append(thumb);
    const body = el('<div class="lib-cardbody"></div>');
    const titleText = item.title || item.filename || "未命名";
    body.append(el('<div class="lib-title">' + (q.highlightSearch ? highlightText(titleText, q.search) : esc(titleText)) + "</div>"));
    const sub = el('<div class="lib-sub"></div>');
    const uploaderLabel = [item.uploader, item.channel].find((value) => value && value !== "NA");
    if (uploaderLabel) sub.append(el("<span>" + esc(uploaderLabel) + "</span>"));
    if (item.file_size) sub.append(el("<span>" + esc(fmtSize(item.file_size)) + "</span>"));
    if (item.configuration) sub.append(el("<span>" + esc(item.configuration) + "</span>"));
    body.append(sub);
    const row = el('<div style="display:flex;align-items:center;gap:6px"></div>');
    const details = el('<button class="lib-mini" title="查看详情" aria-label="查看详情">详情</button>');
    details.onclick = (event) => { event.stopPropagation(); openDetail(item); };
    row.append(details);
    if (kind !== "image") {
      const play = el('<button class="lib-mini" title="播放" aria-label="播放">▶</button>');
      play.onclick = (event) => { event.stopPropagation(); window.API.openPlayer(item.hash); };
      row.append(play);
    }
    const star = el('<button class="lib-star' + (item.is_favorite ? " on" : "") + '" title="收藏" aria-label="收藏">★</button>');
    star.onclick = (event) => { event.stopPropagation(); toggleFavorite(item); };
    row.append(star);
    for (const tag of (item.tags || []).slice(0, 3)) row.append(el('<span class="lib-chip">' + esc(tag) + "</span>"));
    body.append(row);
    card.append(body);
    card.onclick = async (event) => {
      if (q.selecting) { const next = !q.selected.has(item.hash); toggleSelect(item.hash, next); renderLibrary(); return; }
      if (event.target.closest("button,input")) return;
      if (await librarySetting("viewInLibraryOpensPlayer", false)) window.API.openPlayer(item.hash);
      else openDetail(item);
    };
    card.onkeydown = (event) => { if (event.key === "Enter") openDetail(item); };
    list.append(card);
  }
  renderRecentShelf();
}

function renderRecentShelf() {
  const q = state.lib;
  const box = document.getElementById("lib-recent");
  const row = document.getElementById("lib-recent-items");
  if (!box || !row) return;
  const filtered = Boolean(q.search.trim() || q.tag || q.category || q.favOnly || q.missingOnly || q.type !== "all" || q.source !== "all" || q.group !== "none" || q.selecting || q.page !== 1);
  if (!q.recentShelf || filtered) {
    box.classList.add("hidden");
    row.replaceChildren();
    return;
  }
  const recent = window.RecentShelf.pickRecent(q.items, 8);
  if (!recent.length) {
    box.classList.add("hidden");
    row.replaceChildren();
    return;
  }
  box.classList.remove("hidden");
  row.replaceChildren();
  for (const item of recent) {
    const kind = mediaKind(item.filename);
    const card = el('<button class="lib-recent-card" type="button"></button>');
    const thumb = el('<div class="lib-recent-thumb"></div>');
    if (q.censorAge && Number(item.age_limit) > 0) {
      thumb.textContent = "18+";
      thumb.style.color = "#ff9aa8";
    } else {
      const url = thumbUrl(item);
      if (url) thumb.style.backgroundImage = 'url("' + url + '")';
      else thumb.textContent = kind === "audio" ? "♪" : kind === "image" ? "🖼" : "▶";
    }
    card.append(thumb);
    const title = el('<div class="lib-recent-title"></div>');
    title.textContent = item.title || item.filename || "未命名";
    title.title = title.textContent;
    card.append(title);
    card.onclick = async () => {
      if (await librarySetting("viewInLibraryOpensPlayer", false)) window.API.openPlayer(item.hash);
      else openDetail(item);
    };
    row.append(card);
  }
}

function toggleSelect(hash, checked) {
  if (checked) state.lib.selected.add(hash); else state.lib.selected.delete(hash);
  updateBulkBar();
}

function updateBulkBar() {
  const bar = document.getElementById("lib-bulk");
  if (!bar) return;
  const count = state.lib.selected.size;
  bar.classList.toggle("hidden", !state.lib.selecting);
  document.getElementById("lib-bulk-count").textContent = "已选择 " + count + " 项";
  document.getElementById("lib-select-toggle").classList.toggle("active", state.lib.selecting);
}

function openBulkTags() {
  const count = state.lib.selected.size;
  if (!count) { toast("请先选择媒体"); return; }
  const selectedItems = state.lib.items.filter((item) => state.lib.selected.has(item.hash));
  const modal = document.getElementById("lib-modal");
  modal.classList.remove("hidden");
  modal.replaceChildren();
  const box = el('<div class="lib-modal-box" style="width:720px"></div>');
  box.append(el("<h3>批量编辑标签与分类</h3>"));
  box.append(el('<div class="muted" style="margin-bottom:10px">将应用到已选择的 ' + count + ' 项。默认追加，可在下方逐项取消。</div>'));
  box.append(el('<div><label>要添加的标签（逗号分隔）</label><input id="bulk-tags" placeholder="课程, 收藏" /></div>'));
  box.append(el('<div><label>要添加的分类（逗号分隔）</label><input id="bulk-cats" placeholder="学习, 音乐" /></div>'));
  box.append(el('<label class="lib-check" style="margin-top:10px"><input type="checkbox" id="bulk-replace" /> 替换原有标签与分类（谨慎）</label>'));
  box.append(el('<div id="bulk-preview" class="muted" style="margin:8px 0"></div>'));
  box.append(el('<div id="bulk-diff-list" class="preview-items" style="max-height:38vh"></div>'));
  const acts = el('<div class="lib-modal-actions"></div>');
  const cancel = el("<button>取消</button>");
  cancel.onclick = () => modal.classList.add("hidden");
  const apply = el('<button class="primary" disabled>确认应用到已勾选项</button>');
  acts.append(cancel, apply);
  box.append(acts);
  modal.append(box);
  const selection = new Map(selectedItems.map((item) => [item.hash, true]));
  const refresh = () => {
    const parseList = (value) => value.split(/[,，]/).map((part) => part.trim()).filter(Boolean);
    const tags = parseList(document.getElementById("bulk-tags").value);
    const categories = parseList(document.getElementById("bulk-cats").value);
    const mode = document.getElementById("bulk-replace").checked ? "replace" : "append";
    const diff = window.BulkDiff.computeBulkDiff(selectedItems, { tags, categories, mode });
    const checked = diff.rows.filter((row) => row.changed && selection.get(row.hash) !== false).length;
    document.getElementById("bulk-preview").textContent = "模式：" + (mode === "replace" ? "替换" : "追加") + "；有变化 " + diff.changedCount + " 项，无变化 " + diff.unchangedCount + " 项，将应用 " + checked + " 项。";
    apply.textContent = "确认应用到 " + checked + " 项";
    const list = document.getElementById("bulk-diff-list");
    list.replaceChildren();
    diff.rows.forEach((row) => {
      const card = el('<div class="diff-row"></div>');
      const check = el('<input type="checkbox" />');
      check.checked = selection.get(row.hash) !== false && row.changed;
      check.disabled = !row.changed;
      check.onchange = () => { selection.set(row.hash, check.checked); refresh(); };
      const body = el('<div class="grow" style="min-width:0"></div>');
      body.append(el('<div class="title">' + esc(row.title) + '</div>'));
      const tagsLine = el('<div class="muted"></div>');
      tagsLine.textContent = "标签：" + (row.beforeTags.join(", ") || "无") + " → " + (row.nextTags.join(", ") || "无");
      const catsLine = el('<div class="muted"></div>');
      catsLine.textContent = "分类：" + (row.beforeCategories.join(", ") || "无") + " → " + (row.nextCategories.join(", ") || "无");
      body.append(tagsLine, catsLine);
      card.append(check, body);
      list.append(card);
    });
    apply.disabled = diff.rows.filter((row) => row.changed && selection.get(row.hash) !== false).length === 0;
    apply.onclick = async () => {
      const chosen = diff.rows.filter((row) => row.changed && selection.get(row.hash) !== false);
      if (!chosen.length) return;
      apply.disabled = true;
      try {
        await window.API.updateLibraryItems(chosen.map((row) => ({ hash: row.hash, tags: row.nextTags, categories: row.nextCategories })));
        modal.classList.add("hidden");
        toast("已更新 " + chosen.length + " 项的标签与分类");
        state.lib.selected.clear();
        state.lib.selecting = false;
        await loadLibraryFacets();
        await loadLibrary();
      } catch (error) { toast("批量编辑失败：" + error.message, 4000); apply.disabled = false; }
    };
  };
  document.getElementById("bulk-tags").addEventListener("input", refresh);
  document.getElementById("bulk-cats").addEventListener("input", refresh);
  document.getElementById("bulk-replace").addEventListener("change", refresh);
  refresh();
}

function bindLibraryDrop() {
  const view = document.getElementById("library");
  const overlay = document.getElementById("lib-drop-overlay");
  if (!view || !overlay) return;
  let depth = 0;
  const hasFiles = (event) => Array.from(event.dataTransfer?.types || []).includes("Files");
  view.addEventListener("dragenter", (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    depth += 1;
    overlay.classList.remove("hidden");
  });
  view.addEventListener("dragover", (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
  });
  view.addEventListener("dragleave", (event) => {
    if (!hasFiles(event)) return;
    depth = Math.max(0, depth - 1);
    if (depth === 0) overlay.classList.add("hidden");
  });
  view.addEventListener("drop", async (event) => {
    event.preventDefault();
    depth = 0;
    overlay.classList.add("hidden");
    const paths = [];
    for (const file of Array.from(event.dataTransfer?.files || [])) {
      try {
        const filePath = await window.API.getFileDropPath(file);
        if (filePath) paths.push(filePath);
      } catch {}
    }
    if (!paths.length) { toast("拖入内容中没有可导入的本地文件", 4000); return; }
    try {
      const expanded = await window.API.expandMediaPaths(paths);
      if (!expanded || !expanded.length) { toast("文件夹中没有找到支持的媒体文件", 4000); return; }
      await importMedia(expanded);
    } catch (error) {
      toast("读取拖入文件失败：" + error.message, 4000);
    }
  });
}

async function bulkUpdate(patch) {
  const hashes = [...state.lib.selected];
  if (!hashes.length) return;
  await window.API.updateLibraryItems(hashes.map((hash) => ({ hash, ...patch })));
  toast("已更新 " + hashes.length + " 项");
  await loadLibrary();
}

function selectCurrentPage() {
  if (!state.lib.selecting) return;
  const visible = state.lib.items.filter((item) => state.lib.type === "all" || mediaKind(item.filename) === state.lib.type);
  for (const item of visible) state.lib.selected.add(item.hash);
  updateBulkBar();
  renderLibrary();
  toast("已选择本页 " + visible.length + " 项", 2600);
}

async function bulkCheckFiles() {
  const hashes = [...state.lib.selected];
  if (!hashes.length) return;
  let ok = 0, missing = 0, failed = 0;
  const patches = [];
  for (const hash of hashes) {
    const item = state.lib.items.find((entry) => entry.hash === hash);
    if (!item?.filename) { missing += 1; patches.push({ hash, file_missing: 1 }); continue; }
    try {
      const exists = await window.API.validateFileExists(item.filename);
      if (exists) ok += 1; else missing += 1;
      if ((item.file_missing ? 1 : 0) !== (exists ? 0 : 1)) patches.push({ hash, file_missing: exists ? 0 : 1 });
    } catch { failed += 1; }
  }
  if (patches.length) await window.API.updateLibraryItems(patches);
  toast("检查完成：存在 " + ok + "，缺失 " + missing + (failed ? "，失败 " + failed : ""), 4500);
  await loadLibrary();
}

async function bulkRelocate() {
  const hashes = [...state.lib.selected];
  if (!hashes.length) return;
  let done = 0, failed = 0;
  for (const hash of hashes) {
    try { const result = await window.API.relocateLibraryFile(hash); if (result) done++; else break; }
    catch { failed++; }
  }
  if (done) toast("已重新定位 " + done + " 项" + (failed ? "，失败 " + failed : ""));
  await loadLibrary();
}

async function openRelocationScan() {
  const folder = await window.API.selectRelocationFolder();
  if (!folder) return;
  const results = await window.API.findMissingFiles(folder);
  if (!results || !results.length) { toast("没有标记为缺失的文件"); return; }
  renderRelocationResults(results);
}

function renderRelocationResults(results) {
  const modal = document.getElementById("lib-modal");
  modal.classList.remove("hidden");
  modal.replaceChildren();
  const box = el('<div class="lib-modal-box" style="width:680px"></div>');
  box.append(el("<h3>扫描丢失文件</h3>"));
  const matched = results.filter((r) => r.match && !r.ambiguous);
  const ambiguous = results.filter((r) => r.match && r.ambiguous);
  const missing = results.filter((r) => !r.match);
  box.append(el('<div class="muted" style="margin-bottom:8px">可自动匹配 ' + matched.length + " · 需确认 " + ambiguous.length + " · 未找到 " + missing.length + "</div>"));
  const list = el('<div class="preview-items" style="max-height:46vh"></div>');
  for (const entry of results) {
    const row = el('<div class="preview-item"></div>');
    const check = el('<input type="checkbox" />');
    check.checked = Boolean(entry.match && !entry.ambiguous);
    check.disabled = !entry.match || entry.ambiguous;
    entry.selected = check.checked;
    check.onchange = () => { entry.selected = check.checked; };
    row.append(check);
    const label = el('<div class="grow" style="min-width:0"></div>');
    label.append(el('<div class="title">' + esc(entry.title || entry.expected) + "</div>"));
    label.append(el('<div class="muted">' + (entry.match ? (entry.ambiguous ? "需确认 · " : "匹配 · ") + esc(entry.match.path) : "未找到同名文件") + "</div>"));
    row.append(label);
    list.append(row);
  }
  box.append(list);
  const acts = el('<div class="lib-modal-actions"></div>');
  const cancel = el("<button>关闭</button>");
  cancel.onclick = () => modal.classList.add("hidden");
  const apply = el('<button class="primary">应用匹配</button>');
  apply.disabled = !matched.length;
  apply.onclick = async () => {
    const selected = results.filter((entry) => entry.selected && entry.match);
    if (!selected.length) return;
    const applied = await window.API.applyRelocation(selected);
    modal.classList.add("hidden");
    toast("已重新关联 " + (applied?.applied?.length || 0) + " 项");
    await loadLibrary();
  };
  acts.append(cancel, apply);
  box.append(acts);
  modal.append(box);
}

async function loadLibrary() {
  const requestId = ++state.lib.requestId;
  state.lib.loading = true;
  state.lib.loadError = "";
  renderLibrary();
  try {
    const [censorAge, highlightSearch, cardHover, recentShelf] = await Promise.all([
      librarySetting("censorAgeRestrictedContent", true),
      librarySetting("highlightSearchText", true),
      librarySetting("enableCardHoverPreviews", false),
      librarySetting("enableRecentlyAddedShelf", true),
    ]);
    if (requestId !== state.lib.requestId) return;
    state.lib.censorAge = censorAge;
    state.lib.highlightSearch = highlightSearch;
    state.lib.cardHover = cardHover;
    state.lib.recentShelf = recentShelf;
    await fetchLibraryPage();
    if (requestId !== state.lib.requestId) return;
  } catch (error) {
    if (requestId !== state.lib.requestId) return;
    state.lib.loadError = String(error.message || error);
    toast("媒体库读取失败：" + state.lib.loadError, 3500);
  } finally {
    if (requestId === state.lib.requestId) {
      state.lib.loading = false;
      renderLibrary();
    }
  }
}

/* ---------- 详情与操作 ---------- */
async function librarySetting(key, fallback = false) {
  const value = await window.API.getLibrarySettingValue(key, fallback);
  return value === true || value === "true" || value === 1 || value === "1";
}

function findItem(hash) { return state.lib.items.find((item) => item.hash === hash) || null; }

async function loadLibraryItem(hash) {
  return fetchViaEvent(
    () => window.API.getLibraryItem(hash),
    (h) => window.API.onLibraryItemFetched(h),
    () => window.API.removeOnLibraryItemFetched(),
    (value) => value,
  );
}

function toggleFavorite(item) {
  window.API.updateLibraryItem({ hash: item.hash, is_favorite: item.is_favorite ? 0 : 1 });
}

function openDetail(item) {
  state.detailHash = item.hash;
  const box = document.getElementById("lib-detail");
  box.classList.remove("hidden");
  const tags = Array.isArray(item.tags) ? item.tags : [];
  const cats = Array.isArray(item.categories) ? item.categories : [];
  box.replaceChildren();
  const url = thumbUrl(item);
  if (url) box.append(el('<div class="lib-thumb" style="border-radius:10px;margin-bottom:10px;background-image:url(' + "'" + url + "'" + ')"></div>'));
  box.append(el("<h3>" + esc(item.title || item.filename || "未命名") + "</h3>"));
  const meta = el('<div class="meta"></div>');
  const format = item.file_metadata?.format || {};
  const video = (item.file_metadata?.streams || []).find((stream) => stream.codec_type === "video" && !stream.disposition?.attached_pic) || {};
  const audio = (item.file_metadata?.streams || []).find((stream) => stream.codec_type === "audio") || {};
  const resolution = video.width && video.height ? video.width + "×" + video.height : "";
  const rows = [
    ["上传者", item.uploader || item.channel],
    ["分辨率", resolution],
    ["视频编码", video.codec_name],
    ["音频编码", audio.codec_name],
    ["码率", item.bitrate ? Math.round(Number(item.bitrate) / 1000) + " kbps" : ""],
    ["容器", format.format_name],
    ["来源", item.url],
    ["文件", item.filename],
    ["大小", fmtSize(item.file_size)],
    ["时长", fmtDuration(item.duration)],
    ["入库时间", item.createdAt],
    ["配置", item.configuration],
    ["处理来源", item.source_hash ? (findItem(item.source_hash)?.title || item.source_hash) : ""],
    ["处理类型", ({ convert: "格式转换", trim: "片段裁剪", audio: "提取音频", gif: "生成 GIF", compose: "多轨合成", remux: "重新封装", repair: "文件修复" })[item.derived_type] || item.derived_type],
    ["生成时间", item.generated_at],
  ];
  if (item.derived_params) {
    const params = item.derived_params;
    rows.push(["参数", [params.outputFormat, params.trim ? `${params.trim.startTime}s – ${params.trim.endTime}s` : "", params.gifFps ? `${params.gifFps}fps` : ""].filter(Boolean).join(" · ")]);
  }
  for (const [label, value] of rows) {
    if (!value) continue;
    meta.append(el("<div><b>" + label + "：</b>" + esc(value) + "</div>"));
  }
  box.append(meta);
  const tagsBox = el('<div class="detail-group"><div class="detail-label">标签</div><div class="detail-chips"></div></div>');
  if (tags.length) for (const tag of tags) tagsBox.querySelector(".detail-chips").append(el('<span class="lib-chip">' + esc(tag) + "</span>"));
  else tagsBox.querySelector(".detail-chips").append(el('<span class="muted">无标签</span>'));
  box.append(tagsBox);
  const catsBox = el('<div class="detail-group"><div class="detail-label">分类</div><div class="detail-chips"></div></div>');
  if (cats.length) for (const cat of cats) catsBox.querySelector(".detail-chips").append(el('<span class="lib-chip">📁' + esc(cat) + "</span>"));
  else catsBox.querySelector(".detail-chips").append(el('<span class="muted">无分类</span>'));
  box.append(catsBox);
  if (item.notes) box.append(el('<div class="detail-group"><div class="detail-label">备注</div><div class="detail-notes">' + esc(item.notes) + "</div></div>"));
  if (item.source_hash) {
    const jump = el('<button style="margin-top:8px">打开来源媒体</button>');
    jump.onclick = async () => {
      const source = findItem(item.source_hash) || await loadLibraryItem(item.source_hash);
      if (source) openDetail(source); else toast("来源媒体已不在库中");
    };
    box.append(jump);
  }
  box.append(el('<div id="lib-marks" class="meta" style="margin-top:12px"></div>'));
  if (!item.source_hash) {
    const derivedBox = el('<div id="lib-derived" class="derived-panel"><h4>处理结果</h4><div class="muted">正在读取…</div></div>');
    box.append(derivedBox);
    loadDerived(item);
  }

  const actions = el('<div class="lib-detail-actions"></div>');
  const add = (label, fn, cls) => { const b = el("<button" + (cls ? ' class="' + cls + '"' : "") + ">" + label + "</button>"); b.onclick = fn; actions.append(b); };
  add("▶ 播放", () => window.API.openPlayer(item.hash));
  add("外部播放器", () => window.API.openFileWithApp(item.filename, "default").then(() => toast("已用系统默认程序打开")).catch((error) => toast("打开失败：" + error.message, 4000)));
  add("打开位置", () => window.API.showFile(item.filename).then(() => toast("已在文件夹中显示")));
  add("复制路径", async () => { await window.API.copyText(item.filename || ""); toast("文件路径已复制"); });
  add("媒体处理", () => useItemInTool(item));
  add("检查文件", async () => {
    const exists = await window.API.validateFileExists(item.filename);
    if (item.file_missing === (exists ? 1 : 0)) { toast(exists ? "文件存在" : "文件缺失"); return; }
    window.API.updateLibraryItem({ hash: item.hash, file_missing: exists ? 0 : 1 });
    toast(exists ? "文件存在，已更新状态" : "文件缺失，已更新状态");
  });
  add("重新定位文件", async () => {
    try {
      const updated = await window.API.relocateLibraryFile(item.hash);
      if (!updated) return;
      toast("已重新关联文件");
      openDetail(updated);
    } catch (error) { toast("重新定位失败：" + error.message, 4000); }
  });
  add("重新索引字幕", async () => {
    try {
      const result = await window.API.reindexSubtitlesForItem(item.id);
      toast(result ? "字幕索引已更新" : "没有可索引的字幕");
      loadMarks(item);
    } catch (error) { toast("重新索引失败：" + error.message, 4000); }
  });
  add("编辑信息", () => openEditor(item));
  add(item.is_favorite ? "取消收藏" : "收藏", () => toggleFavorite(item));
  add("移出资料库", () => confirmModal({
    title: "移出资料库",
    text: "仅删除管理记录（含标签、备注等），不会删除磁盘文件：“" + (item.title || item.filename) + "”。确定继续？",
    ok: "移出",
    danger: true,
    onOk: () => window.API.removeItemByHash(item.hash),
  }));
  add("删除文件", () => confirmModal({
    title: "删除文件",
    text: "将从磁盘删除该文件并移出资料库：“" + (item.filename || "") + "”。此操作不可恢复，确定继续？",
    ok: "永久删除",
    danger: true,
    onOk: async () => {
      try {
        const result = await window.API.deleteFileByHash(item.hash);
        if (!result?.ok) {
          const reason = result?.error?.hint || result?.error?.message || "未知原因";
          toast("删除失败，条目已保留：" + reason, 5000);
          return;
        }
        toast("文件已删除");
      } catch (error) {
        toast("删除失败，条目已保留：" + cleanError(error), 5000);
      }
    },
  }), "danger");
  box.append(actions);
  const close = el('<button style="margin-top:10px">关闭</button>');
  close.onclick = closeDetail;
  box.append(close);
  loadMarks(item);
}

async function loadDerived(item) {
  const target = document.getElementById("lib-derived");
  if (!target) return;
  const children = await window.API.getDerivedItems(item.hash).catch(() => []);
  target.replaceChildren(el("<h4>处理结果</h4>"));
  if (!children || !children.length) { target.append(el('<div class="muted">还没有处理结果。</div>')); return; }
  for (const child of children) {
    const row = el('<div class="derived-row"></div>');
    const label = el('<span class="grow"></span>');
    label.textContent = (child.derived_type || "处理") + " · " + (child.title || child.filename || "");
    const open = el("<button>打开</button>");
    open.onclick = () => openDetail(child);
    const play = el("<button>播放</button>");
    play.onclick = () => window.API.openPlayer(child.hash);
    row.append(label, open, play);
    target.append(row);
  }
}

async function loadMarks(item) {
  const target = document.getElementById("lib-marks");
  if (!target) return;
  let tracks = [], marks = [];
  try {
    [tracks, marks] = await Promise.all([
      window.API.getSubtitleTracks(item.id),
      window.API.getPointsOfInterest(item.id),
    ]);
  } catch { return; }
  target.replaceChildren();
  const sub = el('<div><b>字幕：</b>' + (tracks && tracks.length ? tracks.map((t) => esc(t.lang || t.source || "未知")).join("、") : "无") + "</div>");
  target.append(sub);
  const list = el('<div style="margin-top:6px"><b>书签：</b></div>');
  if (!marks || !marks.length) list.append(el("<span>无</span>"));
  for (const mark of marks || []) {
    const line = el('<div class="bookmark-row" style="margin:4px 0;display:flex;align-items:center;gap:6px"></div>');
    const t = (Number(mark.t_ms) || 0) / 1000;
    const label = el('<span class="grow">' + esc(fmtDuration(t)) + " · " + esc(mark.title || mark.type || "书签") + "</span>");
    const jump = el('<button class="lib-mini">跳转播放</button>');
    jump.onclick = () => window.API.openPlayer({ hash: item.hash, start: t });
    const remove = el('<button class="lib-mini danger">删除</button>');
    remove.onclick = async () => {
      await window.API.deletePointOfInterest({ id: mark.id, playlist_id: item.id });
      loadMarks(item);
    };
    line.append(label, jump, remove);
    list.append(line);
  }
  const form = el('<div class="row" style="margin-top:6px"><input id="mark-title" placeholder="书签标题" /><input id="mark-time" type="number" min="0" step="0.1" placeholder="时间（秒）" style="max-width:120px" /><button>添加书签</button></div>');
  form.querySelector("button").onclick = async () => {
    const title = form.querySelector("#mark-title").value.trim();
    if (!title) { toast("请填写书签标题"); return; }
    const seconds = Number(form.querySelector("#mark-time").value) || 0;
    await window.API.addOrUpdatePointOfInterest({ playlist_id: item.id, t_ms: Math.max(0, seconds) * 1000, type: "bookmark", title, payload: {} });
    loadMarks(item);
  };
  list.append(form);
  target.append(list);
}

function closeDetail() {
  state.detailHash = null;
  document.getElementById("lib-detail").classList.add("hidden");
}

function openEditor(item) {
  const modal = document.getElementById("lib-modal");
  modal.classList.remove("hidden");
  const tags = Array.isArray(item.tags) ? item.tags.join(", ") : "";
  const cats = Array.isArray(item.categories) ? item.categories.join(", ") : "";
  modal.replaceChildren();
  const box = el('<div class="lib-modal-box"></div>');
  box.append(el("<h3>编辑信息</h3>"));
  box.append(el('<div><label>标题</label><input id="ed-title" value="' + esc(item.title || "") + '" /></div>'));
  box.append(el('<div><label>标签（逗号分隔）</label><input id="ed-tags" value="' + esc(tags) + '" /></div>'));
  box.append(el('<div><label>分类（逗号分隔）</label><input id="ed-cats" value="' + esc(cats) + '" /></div>'));
  box.append(el('<div><label>备注</label><textarea id="ed-notes">' + esc(item.notes || "") + "</textarea></div>"));
  const acts = el('<div class="lib-modal-actions"></div>');
  const cancel = el("<button>取消</button>");
  cancel.onclick = () => modal.classList.add("hidden");
  const save = el('<button class="primary">保存</button>');
  save.onclick = async () => {
    const parseList = (value) => value.split(/[,，]/).map((part) => part.trim()).filter(Boolean);
    const title = document.getElementById("ed-title").value.trim();
    if (!title) { toast("标题不能为空", 3000); return; }
    save.disabled = true;
    try {
      const updated = await window.API.updateLibraryItem({
        hash: item.hash,
        title,
        notes: document.getElementById("ed-notes").value,
        tags: parseList(document.getElementById("ed-tags").value),
        categories: parseList(document.getElementById("ed-cats").value),
      });
      modal.classList.add("hidden");
      toast("媒体信息已保存");
      await loadLibraryFacets();
      await loadLibrary();
      if (updated && !document.getElementById("lib-detail").classList.contains("hidden")) openDetail(updated);
    } catch (error) {
      toast("保存失败：" + error.message, 4000);
    } finally {
      save.disabled = false;
    }
  };
  acts.append(cancel, save);
  box.append(acts);
  modal.append(box);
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

/* ---------- 导入 ---------- */
async function importMedia(pathsOverride = null) {
  let paths = Array.isArray(pathsOverride) ? pathsOverride.filter(Boolean) : null;
  if (!paths) {
    const picked = await window.API.browseForMediaFiles();
    if (!picked || picked.canceled || !picked.filePaths || !picked.filePaths.length) return;
    paths = picked.filePaths;
  }
  if (!paths.length) return;
  toast("开始导入 " + paths.length + " 个文件…", 4000);
  let ok = 0, fail = 0;
  for (let i = 0; i < paths.length; i++) {
    toast("导入中 " + (i + 1) + "/" + paths.length, 3000);
    try {
      await window.API.importFileToLibrary("default-configuration", paths[i], false, true, [], [], null, null, []);
      ok++;
    } catch { fail++; }
  }
  toast("导入完成：成功 " + ok + (fail ? "，失败 " + fail : ""), 3000);
  await loadLibrary();
  await loadLibraryFacets();
}

/* ---------- 下载输入：链接整理 / 解析预览 / 批量 ---------- */
function classifyPreviewError(error) {
  // 与下载卡片共用 error-codes.js 的分类；未识别的错误直接显示原文。
  const info = window.VesperErrors.describeError(error);
  if (!info.detail) return "解析失败，请检查链接后重试。";
  if (/未能解析/.test(info.detail)) return "未能解析该链接的媒体内容。请确认它是受支持的视频或播放列表，并检查登录状态。";
  if (info.code === "UNKNOWN") return info.detail;
  return info.message + "。" + info.hint;
}

// 下载任务的错误：优先用主进程给的分类，没有时从日志最后一条错误推断。
function downloadErrorInfo(item) {
  const fromLog = Array.isArray(item.log) ? [...item.log].reverse().find((line) => /^ERROR|error|失败|Failed/i.test(String(line || ""))) : "";
  const raw = item.error_message || fromLog || item.activeError || "";
  const info = window.VesperErrors.describeError({ message: raw, code: item.error_code });
  return { ...info, raw: String(raw || "") };
}

function previewEntryUrl(entry) {
  return entry.url || entry.webpage_url || "";
}

function renderPreview() {
  const preview = state.preview;
  const panel = document.getElementById("dl-preview");
  if (!preview) { panel.classList.add("hidden"); return; }
  if (preview.batchResults) { renderBatchResults(preview.batchResults); return; }
  panel.classList.remove("hidden");
  const thumb = document.getElementById("dl-preview-thumb");
  thumb.style.backgroundImage = preview.thumbnail ? 'url("' + preview.thumbnail.replace(/"/g, "%22") + '")' : "";
  thumb.textContent = preview.thumbnail ? "" : (preview.isPlaylist ? "▤" : "▶");
  document.getElementById("dl-preview-title").textContent = preview.title || "解析结果";
  document.getElementById("dl-preview-meta").textContent = [
    preview.extractor,
    preview.isPlaylist ? "播放列表" : "单条媒体",
    preview.isPlaylist ? preview.count + " 个条目" : "",
    preview.duration ? "时长 " + fmtDuration(preview.duration) : "",
    preview.uploader,
  ].filter(Boolean).join(" · ");
  const warning = document.getElementById("dl-preview-warning");
  if (preview.warnings && preview.warnings.length) {
    warning.classList.remove("hidden");
    warning.textContent = "部分信息未能读取：" + classifyPreviewError(preview.warnings[0]);
  } else warning.classList.add("hidden");
  const items = document.getElementById("dl-preview-items");
  items.replaceChildren();
  const entries = preview.entries || [];
  if (entries.length > 1) {
    entries.forEach((entry, index) => {
      const row = el('<label class="preview-item"></label>');
      const check = el('<input type="checkbox" />');
      check.checked = entry.selected !== false;
      check.onchange = () => { entry.selected = check.checked; updatePreviewCount(); };
      row.append(check);
      row.append(el('<span class="index">' + esc(entry.playlist_index || index + 1) + "</span>"));
      if (entry.thumbnail) {
        const img = el('<img alt="" />');
        img.src = entry.thumbnail;
        img.onerror = () => img.remove();
        row.append(img);
      }
      row.append(el('<span class="title">' + esc(entry.title || previewEntryUrl(entry) || "未命名条目") + "</span>"));
      items.append(row);
    });
  } else if (entries.length === 1) {
    const row = el('<label class="preview-item"></label>');
    const check = el('<input type="checkbox" />');
    check.checked = entries[0].selected !== false;
    check.onchange = () => { entries[0].selected = check.checked; updatePreviewCount(); };
    row.append(check, el('<span class="title">' + esc(entries[0].title || preview.url) + "</span>"));
    items.append(row);
  }
  updatePreviewCount();
}

function updatePreviewCount() {
  const preview = state.preview;
  if (!preview) return;
  const entries = preview.entries || [];
  const selected = entries.length > 1 ? entries.filter((entry) => entry.selected !== false).length : entries.length;
  const count = document.getElementById("dl-preview-count");
  count.textContent = preview.isPlaylist ? "已选择 " + selected + " / " + entries.length + " 个条目" : "将添加 1 个任务";
  document.getElementById("dl-preview-add").disabled = preview.isPlaylist ? selected === 0 : false;
}

async function currentMetadataArgs() {
  try {
    const name = document.getElementById("config").value;
    const config = name === "default-configuration" ? state.config : await window.API.loadConfigQuiet(name);
    if (!config) return [];
    const built = await window.API.buildArgs(config);
    return Array.isArray(built.metadata_args) ? built.metadata_args : [];
  } catch { return []; }
}

async function parsePreview() {
  const input = document.getElementById("url").value.trim();
  if (!input) { toast("请先粘贴链接或分享文案"); return; }
  const classified = await window.API.extractLinks(input);
  if (!classified.urls.length) { toast("没有找到 http(s) 链接，请检查粘贴内容", 3500); return; }
  if (classified.urls.length > 1) {
    document.getElementById("dl-batch").classList.remove("hidden");
    document.getElementById("dl-batch-text").value = classified.urls.join("\n");
    document.getElementById("dl-batch-status").textContent = "已提取 " + classified.urls.length + " 个链接，请点击“整理并解析”。";
    return;
  }
  const url = classified.urls[0];
  document.getElementById("url").value = url;
  const button = document.querySelector('#download-form button[type="submit"]');
  button.disabled = true;
  button.textContent = "解析中…";
  try {
    const metadataArgs = await currentMetadataArgs();
    const preview = await window.API.previewMedia(url, metadataArgs);
    preview.selection = { checked: true };
    state.preview = preview;
    renderPreview();
  } catch (error) {
    toast("解析失败：" + classifyPreviewError(error), 5000);
  } finally {
    button.disabled = false;
    button.textContent = "解析链接";
  }
}

function closePreview() {
  state.preview = null;
  renderPreview();
}

async function addPreviewToQueue() {
  const preview = state.preview;
  if (!preview) return;
  if (preview.batchResults) { await addBatchToQueue(); return; }
  const configName = document.getElementById("config").value;
  const config = configName === "default-configuration" ? state.config : await window.API.loadConfigQuiet(configName);
  const { args, metadata_args, prescript, postscript } = await window.API.buildArgs(config);
  const button = document.getElementById("dl-preview-add");
  button.disabled = true;
  button.textContent = "添加中…";
  let added = 0, failed = 0;
  try {
    let targets = preview.entries.length > 1
      ? preview.entries.filter((entry) => entry.selected !== false).map((entry) => previewEntryUrl(entry)).filter(Boolean)
      : [preview.url];
    let skippedExisting = 0;
    if (document.getElementById("dl-preview-skip-existing")?.checked && targets.length) {
      try {
        const existing = await window.API.getLibraryUrls(targets);
        const partition = window.DownloadPrecheck.partitionNewTargets(targets, existing);
        skippedExisting = partition.skipped.length;
        targets = partition.fresh;
      } catch {}
    }
    for (const target of targets) {
      try {
        await window.API.download(target, args, metadata_args, configName, false, prescript, postscript);
        added++;
      } catch {
        failed++;
      }
    }
    toast("已加入队列 " + added + " 个任务" + (skippedExisting ? "，跳过已入库 " + skippedExisting + " 个" : "") + (failed ? "，失败 " + failed + " 个" : ""), 3500);
    if (added) closePreview();
  } finally {
    button.disabled = false;
    button.textContent = "加入下载队列";
  }
}

async function parseBatch() {
  const text = document.getElementById("dl-batch-text").value;
  const classified = await window.API.classifyBatchUrls(text);
  const previewUrls = classified.urls || [];
  document.getElementById("dl-batch-status").textContent = previewUrls.length ? "识别到 " + previewUrls.length + " 个唯一链接；" + (classified.note || "") : "没有找到有效链接。";
  if (!previewUrls.length) return;
  const button = document.getElementById("dl-batch-parse");
  const cancel = document.getElementById("dl-preview-cancel");
  button.disabled = true;
  state.batch.cancelled = false;
  cancel.classList.remove("hidden");
  try {
    const metadataArgs = await currentMetadataArgs();
    const results = [];
    for (let index = 0; index < previewUrls.length; index++) {
      if (state.batch.cancelled) { document.getElementById("dl-batch-status").textContent = "已取消解析，未提交未确认任务"; break; }
      const url = previewUrls[index];
      document.getElementById("dl-batch-status").textContent = "解析 " + (index + 1) + " / " + classified.urls.length;
      try {
        const preview = await window.API.previewMedia(url, metadataArgs);
        results.push({ url, ok: true, preview });
      } catch (error) {
        results.push({ url, ok: false, error: classifyPreviewError(error) });
      }
    }
    state.batch = { text, urls: classified.urls, results, busy: false };
    const ok = results.filter((r) => r.ok).length;
    document.getElementById("dl-batch-status").textContent = "解析完成：成功 " + ok + "，失败 " + (results.length - ok);
    state.preview = { url: "batch", title: "批量解析结果", isPlaylist: true, count: ok, thumbnail: "", entries: [], warnings: [], batchResults: results };
    // 批量结果单独显示，不套用单条/播放列表的选择面板
    renderBatchResults(results);
  } finally {
    button.disabled = false;
    // 解析结束后取消按钮不再需要，但保留结果面板供重试。
    if (document.querySelector('#dl-preview-items .preview-item')) cancel.classList.add("hidden");
  }
}

function renderBatchResults(results) {
  const panel = document.getElementById("dl-preview");
  panel.classList.remove("hidden");
  document.getElementById("dl-preview-title").textContent = "批量解析结果";
  document.getElementById("dl-preview-meta").textContent = "成功 " + results.filter((r) => r.ok).length + " · 失败 " + results.filter((r) => !r.ok).length;
  document.getElementById("dl-preview-thumb").textContent = "▤";
  document.getElementById("dl-preview-thumb").style.backgroundImage = "";
  const warning = document.getElementById("dl-preview-warning");
  const failed = results.filter((r) => !r.ok);
  if (failed.length) {
    warning.classList.remove("hidden");
    warning.textContent = "失败项：" + failed.slice(0, 2).map((r) => r.error).join("；") + (failed.length > 2 ? "…" : "");
  } else warning.classList.add("hidden");
  const items = document.getElementById("dl-preview-items");
  items.replaceChildren();
  results.forEach((result) => {
    const row = el('<div class="preview-item"></div>');
    if (result.ok) {
      const check = el('<input type="checkbox" checked />');
      check.onchange = () => { result.selected = check.checked; };
      result.selected = true;
      row.append(check);
    } else {
      const check = el('<input type="checkbox" />');
      check.checked = result.selected === true;
      check.onchange = () => { result.selected = check.checked; };
      result.selected = false;
      row.append(check);
    }
    row.append(el('<span class="title' + (result.ok ? "" : " preview-error") + '">' + esc(result.ok ? (result.preview.title || result.url) : result.url + " · " + result.error) + "</span>"));
    items.append(row);
  });
  document.getElementById("dl-preview-count").textContent = "勾选失败项可只重试解析；成功项可加入队列";
  document.getElementById("dl-preview-add").disabled = false;
  document.getElementById("dl-preview-add").textContent = failed.length ? "加入成功项 / 重试失败项" : "加入成功项";
  state.preview.batchResults = results;
}

async function addBatchToQueue() {
  const results = state.preview?.batchResults || state.batch.results;
  if (!results) return;
  const configName = document.getElementById("config").value;
  const config = configName === "default-configuration" ? state.config : await window.API.loadConfigQuiet(configName);
  const { args, metadata_args, prescript, postscript } = await window.API.buildArgs(config);
  let added = 0, failed = 0;
  // 失败项若被勾选，只重新解析，不误加进队列。
  const retry = results.filter((item) => !item.ok && item.selected === true);
  for (const result of retry) {
    try {
      result.preview = await window.API.previewMedia(result.url, metadata_args);
      result.ok = true;
      result.error = "";
    } catch (error) {
      result.error = classifyPreviewError(error);
    }
  }
  for (const result of results.filter((item) => item.ok && item.selected !== false)) {
    try { await window.API.download(result.preview.entries?.length === 1 ? previewEntryUrl(result.preview.entries[0]) : result.url, args, metadata_args, configName, false, prescript, postscript); added++; }
    catch { failed++; }
  }
  toast("批量添加完成：" + added + " 个任务" + (failed ? "，失败 " + failed : "") + (retry.length ? "；重试解析 " + retry.length + " 项" : ""), 3500);
  renderBatchResults(results);
}

/* ---------- 下载 ---------- */
function downloadState(item) { return item.state || "ready"; }
async function refreshDownloads() {
  const items = await window.API.getDownloadState();
  state.downloads = {};
  for (const item of items || []) state.downloads[item.metadata?.id || item.hash] = item;
  renderDownloads();
}
function renderDownloads() {
  const list = document.getElementById("download-list");
  const items = Object.values(state.downloads).filter((item) => !item.metadata?.is_cleared).sort((a, b) => (a.metadata?.id > b.metadata?.id ? -1 : 1));
  const shown = window.DownloadFilter.filterDownloads(items, { filter: state.dlFilter, search: state.dlSearch });
  const active = items.filter((item) => ["downloading", "preprocessing", "ready"].includes(downloadState(item))).length;
  document.getElementById("nav-badge").textContent = active ? `${active} 个进行中` : "";
  document.getElementById("dl-count").textContent = items.length ? `共 ${items.length} 个任务` : "";
  list.replaceChildren();
  if (!shown.length) {
    list.append(el('<div class="lib-empty">' + (state.dlSearch ? "没有匹配的下载记录。" : state.dlFilter === "all" ? "还没有下载任务。粘贴链接开始第一个下载。" : "当前筛选下没有任务。") + "</div>"));
    return;
  }
  const seen = new Set();
  for (const item of shown) {
    const id = item.metadata?.id || item.hash;
    const existing = list.querySelector('[data-id="' + esc(id) + '"]');
    if (existing) { updateDownloadCard(existing, item); seen.add(String(id)); continue; }
    const card = el('<article class="card" data-id="' + esc(id) + '"></article>');
    card.append(el('<div class="card-head"><h3></h3><span class="state-badge"></span></div>'));
    card.append(el('<div class="meta"></div>'));
    card.append(el('<div class="progress"><div></div></div>'));
    card.append(el('<div class="actions"></div>'));
    list.append(card);
    updateDownloadCard(card, item);
    seen.add(String(id));
  }
  for (const card of [...list.querySelectorAll(".card")]) if (!seen.has(card.dataset.id)) card.remove();
}

async function requeueHistory(item) {
  const name = item.configuration || "default-configuration";
  try {
    // buildArgs 需要配置对象；直接传配置名会生成空参数，保存位置、格式等设置全部失效。
    if (name !== "default-configuration" && !state.configs.includes(name)) throw new Error("找不到下载配置“" + name + "”，可能已被删除");
    const config = await window.API.loadConfigQuiet(name);
    const built = await window.API.buildArgs(config);
    await window.API.download(item.url, built.args, built.metadata_args, name, false, built.prescript, built.postscript);
    toast("已重新加入下载队列", 3000);
  } catch (error) {
    toast("重新下载失败：" + cleanError(error), 4000);
  }
}

// 只更新进度条和说明文字，供高频的进度推送使用。
function updateDownloadProgress(card, item) {
  const stateName = downloadState(item);
  const percent = Number(item.status?.percent_complete || 0);
  const errorInfo = item.state === "error" || item.state === "failed" ? downloadErrorInfo(item) : null;
  const total = Number(item.status?.total_downloads) || 1;
  const current = Number(item.status?.current_download) || 0;
  card.querySelector(".meta").textContent = [
    stateName === "downloading" && !percent ? "正在解析网页并准备下载…" : "",
    stateName === "downloading" && percent ? percent.toFixed(1) + "%" : "",
    stateName === "downloading" && total > 1 && current ? "第 " + current + "/" + total + " 项" : "",
    item.metadata?.filename,
    stateName !== "complete" && item.status?.speed && item.status.speed !== "~" ? item.status.speed : "",
    stateName !== "complete" && item.status?.eta && item.status.eta !== "~" ? "剩余 " + item.status.eta : "",
    item.status?.total && item.status.total !== "~" ? item.status.total : "",
    errorInfo ? errorInfo.message + "：" + errorInfo.hint : "",
  ].filter(Boolean).join(" · ") || item.url || "";
  card.querySelector(".meta").title = errorInfo?.raw || "";
  card.querySelector(".progress").classList.toggle("hidden", ["failed", "error", "canceled", "interrupted"].includes(stateName));
  card.querySelector(".progress > div").style.width = (stateName === "complete" ? 100 : Math.min(100, Math.max(0, percent))) + "%";
}

function updateDownloadCard(card, item) {
  const stateName = downloadState(item);
  const isHistory = Boolean(item.history || item.restored);
  const displayTitle = item.metadata?.title && item.metadata.title !== "Unknown" ? item.metadata.title : (item.metadata?.url || item.url || "未命名下载");
  card.querySelector("h3").textContent = displayTitle;
  const badge = card.querySelector(".state-badge");
  badge.textContent = ({ ready: "排队中", downloading: "下载中", preprocessing: "解析中", complete: "已完成", error: "失败", interrupted: "已中断", paused: "已暂停", canceled: "已取消" })[stateName] || stateName;
  badge.className = "state-badge " + stateName;
  const errorDetail = downloadErrorInfo(item).raw;
  updateDownloadProgress(card, item);
  const actions = card.querySelector(".actions");
  actions.replaceChildren();
  const id = item.metadata?.id;
  const add = (label, fn, cls) => { const b = el("<button" + (cls ? ' class="' + cls + '"' : "") + ">" + label + "</button>"); b.onclick = fn; actions.append(b); };
  if (isHistory) {
    if (stateName === "complete") {
      add("打开位置", () => item.metadata?.filename && window.API.showFile(item.metadata.filename));
      add("在媒体库查看", () => { showView("library"); const input = document.getElementById("lib-search"); input.value = item.metadata?.title || ""; state.lib.search = input.value; state.lib.page = 1; loadLibrary(); });
    } else {
      add("重新下载", () => requeueHistory(item));
    }
    add("移除记录", async () => { await window.API.clearDownloadById(id); await refreshDownloads(); }, "danger");
    add("日志", () => window.API.openLog(id));
    return;
  }
  if (["downloading", "preprocessing"].includes(stateName)) {
    add("暂停", () => window.API.pauseDownload(id));
    add("取消", () => window.API.cancelDownload(id), "danger");
  } else if (stateName === "paused") {
    add("继续", () => window.API.resumeDownload(id));
    add("取消", () => window.API.cancelDownload(id), "danger");
  } else if (stateName === "error" || stateName === "canceled") {
    add("重试", () => window.API.restartDownload(id, false));
    if (stateName === "error") {
      add("复制错误", async () => {
        const lines = [String(item.metadata?.title || item.url || ""), String(errorDetail || "未记录具体错误")].filter(Boolean);
        try { await window.API.copyText(lines.join("\n")); toast("错误信息已复制"); } catch (error) { toast("复制失败：" + error.message, 4000); }
      });
    }
    add("取消", () => window.API.cancelDownload(id), "danger");
  } else if (stateName === "complete") {
    add("打开位置", () => item.metadata?.filename && window.API.showFile(item.metadata.filename));
    add("在媒体库查看", () => { showView("library"); const input = document.getElementById("lib-search"); input.value = item.metadata?.title || ""; state.lib.search = input.value; state.lib.page = 1; loadLibrary(); });
    add("清除", async () => { await window.API.clearDownloadById(id); await refreshDownloads(); });
  } else {
    add("取消", () => window.API.cancelDownload(id), "danger");
  }
  add("日志", () => window.API.openLog(id));
}

function bindDownloadControls() {
  document.querySelectorAll("#dl-toolbar [data-filter]").forEach((button) => button.onclick = () => {
    state.dlFilter = button.dataset.filter;
    document.querySelectorAll("#dl-toolbar [data-filter]").forEach((b) => b.classList.toggle("active", b === button));
    renderDownloads();
  });
  document.getElementById("dl-search").addEventListener("input", (event) => { state.dlSearch = event.target.value; renderDownloads(); });
  document.getElementById("dl-pause-all").onclick = () => window.API.pauseAllDownloads();
  document.getElementById("dl-resume-all").onclick = () => window.API.resumeAllDownloads();
  document.getElementById("dl-clear-done").onclick = async () => { await window.API.clearAllDownloads("complete"); await refreshDownloads(); };
}

/* ---------- 媒体处理 ---------- */
const TOOL_NAMES = { convert: "格式转换", trim: "片段裁剪", audio: "提取音频", "audio-convert": "音频转换", gif: "生成 GIF", compose: "多轨合成（画中画）", remux: "重新封装（Remux）", repair: "文件修复" };
function renderToolOptions() {
  const box = document.getElementById("tool-options");
  box.replaceChildren();
  const tool = state.tool.name;
  const add = (html) => box.append(el(html));
  if (tool === "convert") {
    add('<label>输出格式<select id="opt-format"><option value="mp4">MP4</option><option value="mkv">MKV</option><option value="webm">WebM</option><option value="mov">MOV</option></select></label>');
    add('<label>视频编码<select id="opt-vcodec"><option value="libx264">H.264</option><option value="libx265">H.265</option><option value="copy">直接复制</option></select></label>');
  } else if (tool === "audio" || tool === "audio-convert") {
    add('<label>音频格式<select id="opt-format"><option value="mp3">MP3</option><option value="m4a">M4A</option><option value="flac">FLAC</option><option value="wav">WAV</option><option value="aac">AAC</option><option value="ogg">OGG</option></select></label>');
    add('<label>码率<select id="opt-bitrate"><option value="192k">192k</option><option value="128k">128k</option><option value="320k">320k</option></select></label>');
    if (tool === "audio-convert") add('<p class="muted">音频转换会重新编码，适合改格式或码率；仅提取视频音轨请使用“提取音频”。</p>');
  } else if (tool === "compose") {
    add('<div><label>叠加轨文件</label><div class="row"><button type="button" id="opt-overlay-pick">选择叠加文件</button><span id="opt-overlay-path" class="muted">未选择</span></div></div>');
    add('<div class="inline"><label>叠加开始（秒）<input id="opt-start" type="number" value="1" min="0" step="0.1" /></label><label>叠加结束（秒，可空）<input id="opt-end" type="number" min="0" step="0.1" /></label></div>');
    add('<div class="inline"><label>位置<select id="opt-position"><option value="top-right">右上</option><option value="top-left">左上</option><option value="bottom-right">右下</option><option value="bottom-left">左下</option><option value="center">居中</option></select></label><label>宽度 %<input id="opt-width-percent" type="number" value="30" min="5" max="90" /></label></div>');
    add('<label class="lib-check"><input type="checkbox" id="opt-mix-overlay-audio" /> 混合叠加轨音频（要求叠加文件有音轨）</label>');
    add('<div class="inline volume-controls hidden"><label>底轨音量 %<input id="opt-base-volume" type="number" value="100" min="0" max="200" /></label><label>叠加轨音量 %<input id="opt-overlay-volume" type="number" value="100" min="0" max="200" /></label></div>');
    add('<p class="muted">双轨 MVP：可保留底轨原音频并可选混合叠加轨音频；复杂多轨时间线仍不支持。</p>');
    const pick = box.querySelector("#opt-overlay-pick");
    const path = box.querySelector("#opt-overlay-path");
    pick.onclick = async () => {
      const picked = await window.API.browseForMediaFiles();
      if (!picked || picked.canceled || !picked.filePaths?.length) return;
      state.tool.overlay = picked.filePaths[0];
      path.textContent = state.tool.overlay;
    };
    if (state.tool.overlay) path.textContent = state.tool.overlay;
    const mixBox = box.querySelector("#opt-mix-overlay-audio");
    const volumeBox = box.querySelector(".volume-controls");
    mixBox.onchange = () => volumeBox.classList.toggle("hidden", !mixBox.checked);
  } else if (tool === "remux") {
    add('<label>目标容器<select id="opt-format"><option value="mkv">MKV</option><option value="mp4">MP4</option><option value="mov">MOV</option></select></label>');
    add('<p class="muted">只更换容器，不重新编码视频/音频；源编码器与目标容器不兼容时会失败。</p>');
  } else if (tool === "gif") {
    add('<div class="inline"><label>帧率<input id="opt-fps" type="number" value="12" min="1" max="30" /></label><label>宽度<input id="opt-width" type="number" value="480" min="80" /></label></div>');
  } else if (tool === "trim" || tool === "gif") {
    // GIF 也支持裁剪时间
  }
  if (tool === "trim") {
    add('<div class="inline"><label>开始（秒）<input id="opt-start" type="number" value="0" min="0" step="0.1" /></label><label>结束（秒）<input id="opt-end" type="number" min="0" step="0.1" /></label></div>');
    add('<label class="inline"><input id="opt-accurate" type="checkbox" checked /> 精确裁剪（较慢）</label>');
    add('<label>输出格式<select id="opt-format"><option value="mp4">MP4</option><option value="mkv">MKV</option><option value="mp3">MP3（仅音频）</option></select></label>');
  }
  if (tool === "gif") {
    add('<div class="inline"><label>开始（秒，可选）<input id="opt-start" type="number" value="0" min="0" step="0.1" /></label><label>结束（秒，可选）<input id="opt-end" type="number" min="0" step="0.1" /></label></div>');
  }
  const hint = el('<p class="muted">输出默认生成新文件，不会覆盖原文件。</p>');
  box.append(hint);
}

function setToolFile(filePath) {
  state.tool.file = filePath;
  const target = document.getElementById("tool-file");
  target.textContent = filePath || "未选择文件";
}

function useItemInTool(item) {
  if (!item || !item.filename) return;
  state.tool.item = item;
  setToolFile(item.filename);
  showView("tools");
}

async function pickToolFile() {
  const picked = await window.API.browseForMediaFiles();
  if (!picked || picked.canceled || !picked.filePaths?.length) return;
  state.tool.item = null;
  setToolFile(picked.filePaths[0]);
}

function toolItem() {
  if (state.tool.item) return state.tool.item;
  return { hash: "local-" + Date.now(), filename: state.tool.file, duration: 0 };
}

async function runTool() {
  if (state.tool.running) return;
  if (!state.tool.file) { toast("请先选择文件"); return; }
  const tool = state.tool.name;
  const item = toolItem();
  if (!item.duration && state.tool.item) item.duration = state.tool.item.duration;
  const status = document.getElementById("tool-status");
  const bar = document.getElementById("tool-progress");
  const result = document.getElementById("tool-result");
  const resultActions = document.getElementById("tool-result-actions");
  result.classList.add("hidden");
  resultActions.classList.add("hidden");
  state.tool.output = null;
  state.tool.running = true;
  document.getElementById("tool-run").disabled = true;
  state.tool.activeHash = item.hash;
  document.getElementById("tool-cancel").disabled = false;
  bar.style.width = "0%";
  status.textContent = "正在启动处理…";
  try {
    if (tool === "compose") {
      if (!state.tool.overlay) { toast("请先选择叠加轨文件"); return; }
      const options = {
        overlayPath: state.tool.overlay,
        startTime: Number(document.getElementById("opt-start").value) || 0,
        endTime: document.getElementById("opt-end").value === "" ? undefined : Number(document.getElementById("opt-end").value),
        position: document.getElementById("opt-position").value,
        widthPercent: Number(document.getElementById("opt-width-percent").value) || 30,
        mixOverlayAudio: document.getElementById("opt-mix-overlay-audio").checked,
        baseVolume: Number(document.getElementById("opt-base-volume")?.value || 100),
        overlayVolume: Number(document.getElementById("opt-overlay-volume")?.value || 100),
      };
      const output = await window.API.runFfmpegTool("compose", { ...item, filename: item.filename }, options);
      result.textContent = "多轨合成完成：" + output;
      state.tool.output = output;
      result.classList.remove("hidden");
      resultActions.classList.remove("hidden");
      await loadLibrary();
    } else if (tool === "remux") {
      const format = document.getElementById("opt-format").value;
      const output = await window.API.runFfmpegTool("remux", { ...item, filename: item.filename }, { outputFormat: format });
      result.textContent = "重新封装完成：" + output;
      state.tool.output = output;
      result.classList.remove("hidden");
      resultActions.classList.remove("hidden");
      await loadLibrary();
    } else if (tool === "repair") {
      // 后端 repairFile 会自行生成 *_repaired 后缀，参数只需要条目。
      const output = await window.API.repairFile({ ...item, filename: item.filename });
      result.textContent = "修复完成：" + output;
      state.tool.output = output;
      result.classList.remove("hidden");
      resultActions.classList.remove("hidden");
    } else {
      const format = document.getElementById("opt-format")?.value || (tool === "audio" ? "mp3" : tool === "gif" ? "gif" : "mp4");
      const options = { outputFormat: format, outputSuffix: "-" + tool };
      if (tool === "convert") options.videoCodec = document.getElementById("opt-vcodec").value;
      if (tool === "audio" || tool === "audio-convert") { options.audioCodec = { mp3: "libmp3lame", m4a: "aac", aac: "aac", flac: "flac", wav: "pcm_s16le", ogg: "libvorbis" }[format]; options.audioBitrate = document.getElementById("opt-bitrate").value; }
      if (tool === "gif") { options.gifFps = Number(document.getElementById("opt-fps").value) || 12; options.gifWidth = Number(document.getElementById("opt-width").value) || 480; }
      const start = Number(document.getElementById("opt-start")?.value || 0), end = Number(document.getElementById("opt-end")?.value || 0);
      if (end > start) options.trim = { startTime: start, endTime: end, precise: document.getElementById("opt-accurate")?.checked !== false };
      const output = await window.API.runFfmpegTool("convert", { ...item, filename: item.filename }, options);
      result.textContent = "处理完成：" + output;
      state.tool.output = output;
      result.classList.remove("hidden");
      resultActions.classList.remove("hidden");
      await loadLibrary();
    }
    status.textContent = "处理完成。";
  } catch (error) {
    const message = String(error?.message || error || "")
      .replace(/^Error invoking remote method '[^']+': (?:Error: )?/, "");
    if (/cancel(?:led|ed)|aborted/i.test(message)) {
      status.textContent = "已取消处理。";
    } else {
      status.textContent = "处理失败：" + message;
      toast("处理失败：" + message, 4000);
    }
  } finally {
    state.tool.running = false;
    state.tool.activeHash = null;
    document.getElementById("tool-run").disabled = false;
    document.getElementById("tool-cancel").disabled = true;
  }
}

function bindToolControls() {
  document.querySelectorAll("#tool-tabs [data-tool]").forEach((button) => button.onclick = () => {
    state.tool.name = button.dataset.tool;
    document.querySelectorAll("#tool-tabs [data-tool]").forEach((b) => b.classList.toggle("active", b === button));
    renderToolOptions();
    document.getElementById("tool-status").textContent = TOOL_NAMES[state.tool.name];
  });
  document.getElementById("tool-pick").onclick = pickToolFile;
  document.getElementById("tool-from-library").onclick = () => {
    showView("library");
    toast("在媒体库中打开一条媒体，点“媒体处理”");
  };
  document.getElementById("tool-run").onclick = runTool;
  document.getElementById("tool-result-open").onclick = () => {
    if (state.tool.output) window.API.openFileWithApp(state.tool.output, "default").catch((error) => toast("打开失败：" + error.message, 4000));
  };
  document.getElementById("tool-result-folder").onclick = () => {
    if (state.tool.output) window.API.showFile(state.tool.output).catch((error) => toast("打开文件夹失败：" + error.message, 4000));
  };
  document.getElementById("tool-result-reuse").onclick = () => {
    if (!state.tool.output) return;
    state.tool.item = null;
    setToolFile(state.tool.output);
    document.getElementById("tool-status").textContent = "已将输出文件设为新的输入";
    toast("已将输出文件设为新的输入", 3000);
  };
  document.getElementById("tool-cancel").onclick = () => {
    const hash = state.tool.activeHash || state.tool.item?.hash;
    if (!hash) { toast("当前没有可取消的处理任务"); return; }
    window.API.cancelFfmpegTool(hash);
    document.getElementById("tool-status").textContent = "正在取消…";
  };
  window.API.onFfmpegProgress((progress) => {
    if (!state.tool.running) return;
    document.getElementById("tool-progress").style.width = (progress.percent || 0) + "%";
    if (progress.statusText) document.getElementById("tool-status").textContent = progress.statusText;
  });
}

/* ---------- 订阅 ---------- */
async function loadSubscriptions() {
  try {
    const list = await window.API.getSubscriptions();
    if (Array.isArray(list)) { state.subscriptions = list; }
    else {
      state.subscriptions = await fetchViaEvent(
        () => window.API.getSubscriptions(),
        (h) => window.API.onSubscriptionsLoaded(h),
        () => window.API.removeOnSubscriptionsLoaded?.(),
        (items) => items,
      ) || [];
    }
  } catch (error) {
    toast("订阅读取失败：" + error.message, 3500);
  }
  renderSubscriptions();
}

function renderSubscriptions() {
  const list = document.getElementById("sub-list");
  const empty = document.getElementById("sub-empty");
  list.replaceChildren();
  const visible = window.SubscriptionFilter.filterSubscriptions(state.subscriptions, { search: state.subSearch, filter: state.subFilter });
  if (!visible.length) {
    empty.classList.remove("hidden");
    empty.textContent = state.subSearch ? "没有匹配的订阅。" : state.subFilter === "all" ? "还没有订阅。" : "当前筛选下没有订阅。";
    return;
  }
  empty.classList.add("hidden");
  for (const sub of visible) {
    const card = el('<article class="card"></article>');
    const row = el('<div class="sub-row"></div>');
    const body = el('<div class="grow"></div>');
    body.append(el("<h3>" + esc(sub.name) + "</h3>"));
    body.append(el('<div class="meta">' + esc(sub.url) + "</div>"));
    body.append(el('<div class="meta">每 ' + esc(sub.interval) + " " + esc(({ minutes: "分钟", hours: "小时", days: "天" })[sub.intervalUnit] || sub.intervalUnit) + " 检查 · " + esc(sub.configuration || "default-configuration") + " · " + esc(sub.archive || "") + "</div>"));
    const archiveInfo = sub.archiveInfo || null;
    const archiveText = archiveInfo
      ? (archiveInfo.enabled ? "归档去重：已启用" + (archiveInfo.file ? "（" + archiveInfo.file + "）" : "") : "归档去重：未启用（会在下次执行后重复检查已下载内容）")
      : "归档去重：尚未检查，执行一次后显示";
    const archiveLine = el('<div class="meta' + (archiveInfo && !archiveInfo.enabled ? " archive-warn" : "") + '">' + esc(archiveText) + "</div>");
    body.append(archiveLine);
    const schedule = window.SubscriptionSchedule.describeSchedule(sub);
    body.append(el('<div class="meta">上次：' + esc(schedule.lastText) + ' · 下次：' + esc(schedule.nextText) + '</div>'));
    if (sub.lastRun) {
      const run = sub.lastRun;
      const runState = run.state === "complete" ? "完成" : run.state === "failed" ? "失败" : "排队中";
      const detail = run.state === "complete"
        ? (run.imported ? "已入库 " + run.imported + " 项" : "下载完成")
        : (run.message || "");
      const runLine = el('<div class="meta' + (run.state === "failed" ? " archive-warn" : "") + '">最近执行：' + esc(runState) + (detail ? " · " + esc(detail) : "") + (run.title ? " · " + esc(run.title) : "") + '</div>');
      body.append(runLine);
    }
    row.append(body);
    const stateLabel = el('<span class="sub-state ' + esc(sub.state) + '">' + ({ due: "待执行", stale: "即将到期", uptodate: "正常" }[sub.state] || "") + (sub.isPaused ? "（已暂停）" : "") + "</span>");
    row.append(stateLabel);
    const edit = el("<button>编辑</button>");
    edit.onclick = () => openSubscriptionEditor(sub);
    const runNow = el("<button>立即执行</button>");
    runNow.onclick = async () => {
      runNow.disabled = true;
      try {
        const result = await window.API.runSubscriptionNow(sub.id);
        toast(result?.ok ? "已加入下载队列" : "执行失败：" + (result?.error || "未知错误"), 3200);
        await loadSubscriptions();
      } finally { runNow.disabled = false; }
    };
    const pause = el("<button>" + (sub.isPaused ? "恢复" : "暂停") + "</button>");
    pause.onclick = async () => { await window.API.updateSubscription({ ...sub, isPaused: !sub.isPaused }); loadSubscriptions(); };
    const remove = el('<button class="danger">删除</button>');
    remove.onclick = () => confirmModal({ title: "删除订阅", text: "只删除订阅记录，不删除已下载文件。", ok: "删除", danger: true, onOk: async () => { await window.API.removeSubscription(sub.id); loadSubscriptions(); } });
    row.append(edit, runNow, pause, remove);
    card.append(row);
    list.append(card);
  }
}

function openSubscriptionEditor(sub) {
  const modal = document.getElementById("lib-modal");
  modal.classList.remove("hidden");
  modal.replaceChildren();
  const box = el('<div class="lib-modal-box" style="width:560px"></div>');
  box.append(el("<h3>编辑订阅</h3>"));
  const addField = (labelText, input) => {
    const label = el("<label>" + esc(labelText) + "</label>");
    label.append(input);
    box.append(label);
    return input;
  };
  const nameInput = el('<input />'); nameInput.value = sub.name || "";
  const urlInput = el('<input />'); urlInput.value = sub.url || "";
  const intervalInput = el('<input type="number" min="1" />'); intervalInput.value = String(sub.interval || 1);
  const unitSelect = el("<select></select>");
  for (const [value, label] of [["minutes", "分钟"], ["hours", "小时"], ["days", "天"]]) unitSelect.append(new Option(label, value, false, (sub.intervalUnit || "days") === value));
  const configSelect = el("<select></select>");
  for (const name of state.configs || ["default-configuration"]) configSelect.append(new Option(name, name, false, (sub.configuration || "default-configuration") === name));
  addField("名称", nameInput);
  addField("网址", urlInput);
  addField("检查周期", intervalInput);
  addField("周期单位", unitSelect);
  addField("下载配置", configSelect);
  const acts = el('<div class="lib-modal-actions"></div>');
  const cancel = el("<button>取消</button>");
  cancel.onclick = () => modal.classList.add("hidden");
  const save = el('<button class="primary">保存</button>');
  save.onclick = async () => {
    const name = nameInput.value.trim();
    const url = urlInput.value.trim();
    if (!name || !window.SubscriptionSchedule.isValidSubscriptionUrl(url)) { toast("请填写名称和有效的 http(s) 网址", 4000); return; }
    try {
      await window.API.updateSubscription({ ...sub, name, url, interval: Number(intervalInput.value) || 1, intervalUnit: unitSelect.value, configuration: configSelect.value });
      modal.classList.add("hidden");
      await loadSubscriptions();
      toast("订阅已更新");
    } catch (error) {
      toast("更新失败：" + error.message, 4000);
    }
  };
  acts.append(cancel, save);
  box.append(acts);
  modal.append(box);
}

function bindSubscriptionControls() {
  const form = document.getElementById("sub-form");
  form.onsubmit = async (event) => {
    event.preventDefault();
    const name = document.getElementById("sub-name").value.trim();
    const url = document.getElementById("sub-url").value.trim();
    if (!name || !url) { toast("请填写订阅名称和网址"); return; }
    if (!window.SubscriptionSchedule.isValidSubscriptionUrl(url)) { toast("请输入有效的 http(s) 订阅网址", 4000); return; }
    await window.API.addSubscription({
      id: "sub-" + Date.now().toString(36),
      name, url,
      configuration: document.getElementById("sub-config").value,
      interval: Number(document.getElementById("sub-interval").value) || 1,
      intervalUnit: document.getElementById("sub-unit").value,
      lastDownload: 0,
      isPaused: false,
    });
    form.reset();
    document.getElementById("sub-name").focus();
    await loadSubscriptions();
  };
  document.getElementById("sub-search").addEventListener("input", (event) => { state.subSearch = event.target.value; renderSubscriptions(); });
  document.querySelectorAll("#sub-filter-group [data-sub-filter]").forEach((button) => button.onclick = () => {
    state.subFilter = button.dataset.subFilter;
    document.querySelectorAll("#sub-filter-group [data-sub-filter]").forEach((entry) => entry.classList.toggle("active", entry === button));
    renderSubscriptions();
  });
  document.getElementById("sub-export").onclick = async () => {
    try {
      const result = await window.API.exportSubscriptions();
      toast(result?.canceled ? "已取消导出" : "订阅已导出", 3000);
    } catch (error) { toast("导出失败：" + error.message, 4000); }
  };
  document.getElementById("sub-import").onclick = async () => {
    try {
      const result = await window.API.importSubscriptions();
      if (result?.canceled) return;
      toast("订阅已导入", 3000);
      await loadSubscriptions();
    } catch (error) { toast("导入失败：" + error.message, 4000); }
  };
  window.API.onSubscriptionsDue((items) => {
    toast("有 " + (items?.length || 0) + " 个订阅已到期", 4000);
    loadSubscriptions();
  });
}

/* ---------- 设置 ---------- */
async function getLibrarySetting(key, fallback) {
  try {
    const value = await window.API.getLibrarySettingValue(key, fallback);
    return value;
  } catch { return fallback; }
}

const LIBRARY_SETTING_FIELDS = [
  ["enableLibrary", "set-enable-library"],
  ["generatePreviews", "set-generate-previews"],
  ["enableCardHoverPreviews", "set-card-hover"],
  ["useHardwareAcceleration", "set-hardware"],
  ["enableLocalSharing", "set-local-sharing"],
  ["censorAgeRestrictedContent", "set-censor-age"],
  ["deriveTagsFromMetadataOnEntry", "set-derive-tags"],
  ["highlightSearchText", "set-highlight"],
  ["enableRecentlyAddedShelf", "set-recent-shelf"],
  ["indexSubtitlesForSearch", "set-index-subtitles"],
  ["autoLocalizeThumbnails", "set-auto-localize-thumbs"],
  ["viewInLibraryOpensPlayer", "set-view-opens-player"],
  ["fowardUrlToDownloader", "set-forward-url"],
  ["reopenLastLibraryQueue", "set-reopen-queue"],
];

function formatDeviceTime(timestamp) {
  const value = Number(timestamp);
  if (!value) return "未知";
  try {
    return new Date(value).toLocaleString("zh-CN", { hour12: false });
  } catch {
    return new Date(value).toISOString();
  }
}

async function loadPairedDevices() {
  const list = document.getElementById("set-paired-devices");
  const status = document.getElementById("set-devices-status");
  if (!list) return;
  status.textContent = "正在读取…";
  try {
    const result = await window.API.runServerTool("list_devices", {});
    if (!result?.success) throw new Error(result?.error || "无法读取设备列表");
    const devices = Array.isArray(result.data) ? result.data : [];
    list.replaceChildren();
    if (!devices.length) {
      list.append(el('<div class="muted">还没有已配对设备。</div>'));
      status.textContent = "手机配对成功后，会显示在这里。";
      return;
    }
    for (const device of devices) {
      const row = el('<div class="paired-device"></div>');
      const info = el('<div class="paired-device-info"></div>');
      info.append(el("<strong>" + esc(device.name || "未知设备") + "</strong>"));
      const meta = [device.model, "最近访问 " + formatDeviceTime(device.lastUsedAt)].filter(Boolean).join(" · ");
      info.append(el('<span class="muted">' + esc(meta) + "</span>"));
      const revoke = el('<button class="danger">撤销访问</button>');
      revoke.onclick = () => confirmModal({
        title: "撤销设备访问",
        text: "撤销后，“" + (device.name || "该设备") + "”需要重新配对才能访问媒体库。",
        ok: "撤销",
        danger: true,
        onOk: async () => {
          const revoked = await window.API.runServerTool("revoke_device", { deviceId: device.id });
          if (revoked?.success && revoked.data?.revoked) {
            toast("已撤销设备访问");
            await loadPairedDevices();
          } else {
            toast("撤销失败：" + (revoked?.error || "设备可能已被移除"), 4000);
          }
        },
      });
      row.append(info, revoke);
      list.append(row);
    }
    status.textContent = "共 " + devices.length + " 台设备。撤销后立即失效。";
  } catch (error) {
    list.replaceChildren();
    status.textContent = "读取设备失败：" + (error.message || error);
  }
}

async function loadSettings() {
  const values = await Promise.all(LIBRARY_SETTING_FIELDS.map(([key]) => getLibrarySetting(key, "false")));
  LIBRARY_SETTING_FIELDS.forEach(([, id], index) => {
    const element = document.getElementById(id);
    if (element) element.checked = values[index] === true || values[index] === "true";
  });
  const languages = await getLibrarySetting("subtitleIndexLanguages", "en");
  let languageList = [];
  if (Array.isArray(languages)) languageList = languages;
  else if (typeof languages === "string") {
    const text = languages.trim();
    if (text.startsWith("[")) {
      try { const parsed = JSON.parse(text); if (Array.isArray(parsed)) languageList = parsed; } catch {}
    }
    if (!languageList.length && text) languageList = text.split(/[,，]/);
  }
  const input = document.getElementById("set-subtitle-langs");
  if (input) input.value = languageList.map((value) => String(value).trim()).filter(Boolean).join(", ");
  loadPairedDevices().catch(() => {});
  try {
    const fresh = await window.API.loadAvailableConfigs();
    if (Array.isArray(fresh) && fresh.length) state.configs = ["default-configuration", ...fresh.filter((name) => name !== "default-configuration")];
  } catch {}
  const omitted = await getLibrarySetting("omitConfigurationFromLibraryImport", []);
  const list = Array.isArray(omitted) ? omitted : [];
  const box = document.getElementById("set-omit-configs");
  if (box) {
    box.replaceChildren();
    for (const name of state.configs || ["default-configuration"]) {
      const label = el('<label></label>');
      const check = el('<input type="checkbox" />');
      check.checked = list.includes(name);
      check.dataset.configName = name;
      label.append(check, document.createTextNode(name));
      box.append(label);
    }
  }
}

function filterSettings() {
  const input = document.getElementById("settings-search");
  if (!input) return;
  const query = input.value;
  const cards = [...document.querySelectorAll("#settings .settings-card")];
  let visible = 0;
  for (const card of cards) {
    const title = card.querySelector("h2")?.textContent || "";
    const titleMatch = window.SettingsSearch.matchesSettingQuery(title, query);
    let cardVisible = titleMatch;
    const items = [...card.children].filter((child) => child.tagName !== "H2");
    for (const item of items) {
      const itemMatch = titleMatch || window.SettingsSearch.matchesSettingQuery(item.textContent || "", query);
      item.classList.toggle("settings-item-hidden", !itemMatch);
      if (itemMatch) cardVisible = true;
    }
    card.classList.toggle("hidden", !cardVisible);
    if (cardVisible) visible += 1;
  }
  document.getElementById("settings-empty").classList.toggle("hidden", visible > 0);
}

function bindAboutAction() {
  window.API.onFileMenuSelection?.((value) => {
    if (value === "aboutVesper") {
      toast("Vesper 0.1.0 · 个人媒体工作台 · 本地运行，不连接原作者服务器", 5000);
      return;
    }
    if (value === "enableAutoClear") {
      try { window.API.setItem("vesper-auto-clear", "1"); window.API.setAutoClear(true); } catch {}
      toast("已开启：完成后自动清除下载记录", 2600);
      return;
    }
    if (value === "disableAutoClear") {
      try { window.API.setItem("vesper-auto-clear", "0"); window.API.setAutoClear(false); } catch {}
      toast("已关闭：完成后保留下载记录", 2600);
      return;
    }
    if (String(value).startsWith("changeLanguage-")) {
      const lang = String(value).slice("changeLanguage-".length);
      try { window.API.setItem("vesper-ui-language", lang); } catch {}
      toast("界面语言：" + lang, 2200);
    }
  });
}

function bindSettingsControls() {
  document.getElementById("set-save-library").onclick = async () => {
    const updates = LIBRARY_SETTING_FIELDS.map(([key, id]) => [key, document.getElementById(id).checked]);
    const raw = document.getElementById("set-subtitle-langs").value;
    updates.push(["subtitleIndexLanguages", [...new Set(raw.split(/[,，]/).map((x) => x.trim()).filter(Boolean))]]);
    updates.push(["omitConfigurationFromLibraryImport", [...document.querySelectorAll("#set-omit-configs input:checked")].map((input) => input.dataset.configName)]);
    await Promise.all(updates.map(([key, value]) => window.API.saveLibrarySetting(key, value)));
    toast("媒体库设置已保存");
  };
  document.getElementById("set-diagnostics").onclick = async () => {
    const status = document.getElementById("set-diagnostics-status");
    status.textContent = "正在生成诊断信息…";
    try {
      const result = await window.API.exportDiagnostics();
      status.textContent = result?.canceled ? "已取消导出" : "诊断信息已导出：" + result.filePath;
    } catch (error) {
      status.textContent = "导出失败：" + error.message;
    }
  };
  document.getElementById("set-backup").onclick = async () => {
    const picked = await window.API.saveFileSelection("vesper-backup.db");
    if (!picked || picked.canceled || !picked.filePath) return;
    const status = document.getElementById("set-backup-status");
    status.textContent = "正在备份…";
    try { await window.API.backupDatabase(picked.filePath); status.textContent = "备份完成：" + picked.filePath; }
    catch (error) { status.textContent = "备份失败：" + error.message; }
  };
  document.getElementById("set-restore").onclick = async () => {
    const picked = await window.API.openFileSelection("vesper-backup.db");
    if (!picked || picked.canceled || !picked.filePaths?.length) return;
    confirmModal({ title: "恢复媒体库", text: "将用所选备份替换当前媒体库。恢复前会校验备份并保留当前库；校验失败不会覆盖现有数据。", ok: "恢复", danger: true, onOk: async () => {
      const status = document.getElementById("set-backup-status");
      status.textContent = "正在校验并恢复…";
      try {
        const result = await window.API.restoreDatabase(picked.filePaths[0]);
        if (result && result.error) {
          status.textContent = "恢复失败，当前媒体库未更改：" + result.error;
          toast("恢复失败，当前媒体库未更改：" + result.error, 5000);
          return;
        }
        status.textContent = "恢复完成，请重新打开媒体库。";
        toast("恢复完成，请重新打开媒体库");
      } catch (error) {
        status.textContent = "恢复失败：" + error.message;
        toast("恢复失败：" + error.message, 4000);
      }
    } });
  };
  document.getElementById("settings-search").addEventListener("input", filterSettings);
  filterSettings();
  const refreshConfigSelect = async () => {
    const names = ["default-configuration", ...((await window.API.loadAvailableConfigs()) || [])];
    const select = document.getElementById("set-config-select");
    const current = select.value;
    select.replaceChildren();
    for (const name of names) select.append(new Option(name, name));
    if (names.includes(current)) select.value = current;
    return names;
  };
  const configNames = () => [...document.getElementById("set-config-select").options].map((option) => option.value);
  // 配置列表变化后，同步下载页和订阅页的配置下拉框。
  const syncConfigPickers = (names) => {
    state.configs = names;
    for (const select of [document.getElementById("config"), document.getElementById("sub-config")]) {
      if (!select) continue;
      const current = select.value;
      select.replaceChildren(...names.map((name) => new Option(name, name)));
      select.value = names.includes(current) ? current : "default-configuration";
    }
  };
  const afterConfigChange = async (selectName) => {
    const names = await refreshConfigSelect();
    syncConfigPickers(names);
    if (selectName && names.includes(selectName)) document.getElementById("set-config-select").value = selectName;
  };
  document.getElementById("set-config-new").onclick = async () => {
    const status = document.getElementById("set-config-status");
    const name = await promptDialog({ title: "新建下载配置", label: "配置名称（以默认配置为模板）", ok: "新建", validate: validateConfigName(configNames()) });
    if (!name) return;
    try {
      await window.API.duplicateConfig("default-configuration", name);
      await afterConfigChange(name);
      status.textContent = "已新建配置：" + name;
    } catch (error) { status.textContent = "新建失败：" + cleanError(error); }
  };
  document.getElementById("set-config-copy").onclick = async () => {
    const from = document.getElementById("set-config-select").value;
    const status = document.getElementById("set-config-status");
    const name = await promptDialog({ title: "复制下载配置", label: "把“" + from + "”复制为", value: from === "default-configuration" ? "" : from + " 副本", ok: "复制", validate: validateConfigName(configNames()) });
    if (!name) return;
    try {
      await window.API.duplicateConfig(from, name);
      await afterConfigChange(name);
      status.textContent = "已复制为：" + name;
    } catch (error) { status.textContent = "复制失败：" + cleanError(error); }
  };
  document.getElementById("set-config-rename").onclick = async () => {
    const from = document.getElementById("set-config-select").value;
    const status = document.getElementById("set-config-status");
    if (from === "default-configuration") { status.textContent = "默认配置不能重命名"; return; }
    const name = await promptDialog({ title: "重命名下载配置", label: "新名称", value: from, ok: "重命名", validate: validateConfigName(configNames(), from) });
    if (!name || name === from) return;
    try {
      await window.API.renameConfig(from, name);
      await afterConfigChange(name);
      status.textContent = "已重命名为：" + name;
    } catch (error) { status.textContent = "重命名失败：" + cleanError(error); }
  };
  document.getElementById("set-config-delete").onclick = async () => {
    const name = document.getElementById("set-config-select").value;
    if (name === "default-configuration") { document.getElementById("set-config-status").textContent = "默认配置不能删除"; return; }
    const status = document.getElementById("set-config-status");
    confirmModal({ title: "删除下载配置", text: "删除配置“" + name + "”？已下载媒体文件不会删除。", ok: "删除", danger: true, onOk: async () => {
      try {
        await window.API.deleteConfig(name);
        await afterConfigChange("default-configuration");
        status.textContent = "已删除配置：" + name;
      } catch (error) { status.textContent = "删除失败：" + cleanError(error); }
    } });
  };
  refreshConfigSelect().catch(() => {});
  document.getElementById("set-bundle-export").onclick = async () => {
    const status = document.getElementById("set-bundle-status");
    try {
      const info = await window.API.getBundleExportables();
      const names = info.configNames || [];
      if (!names.length) { status.textContent = "没有可导出的配置"; return; }
      const picked = await window.API.saveFileSelection("Vesper-configs.vesperbundle");
      if (!picked || picked.canceled || !picked.filePath) return;
      const result = await window.API.exportConfigBundle({ filePath: picked.filePath, configNames: names, includeGlobals: false, urlPatternIds: [], subscriptionIds: [] });
      status.textContent = result?.ok ? "已导出 " + names.length + " 个配置：" + picked.filePath : "导出失败";
    } catch (error) { status.textContent = "导出失败：" + error.message; }
  };
  document.getElementById("set-bundle-import").onclick = async () => {
    const status = document.getElementById("set-bundle-status");
    try {
      const picked = await window.API.openFileSelection("Vesper-configs.vesperbundle");
      if (!picked || picked.canceled || !picked.filePaths?.length) return;
      const opened = await window.API.openConfigBundle(picked.filePaths[0]);
      if (opened?.error) { status.textContent = "无法读取：" + opened.error; return; }
      const configs = (opened.manifest?.configurations || []).map((entry) => ({ bundleName: entry.name, targetName: entry.name, pathOverrides: {} }));
      if (!configs.length) { status.textContent = "配置包中没有配置"; return; }
      const scripts = (opened.manifest?.configurations || []).flatMap((entry) => (entry.scripts || []).map((script) => ({ ...script, config: entry.name })));
      bundleImportModal({ count: configs.length, scripts, onOk: async (includeScripts) => {
        try {
          const result = await window.API.applyConfigBundle({ filePath: picked.filePaths[0], configs, includeGlobals: false, urlPatternIndexes: [], subscriptionIds: [], includeScripts });
          status.textContent = result?.ok ? "已导入 " + (result.imported?.configs?.length || 0) + " 个配置" : "导入失败";
          await loadSettings();
        } catch (error) { status.textContent = "导入失败：" + error.message; }
      } });
    } catch (error) { status.textContent = "导入失败：" + error.message; }
  };
  const showMobileInfo = async () => {
    const status = document.getElementById("set-server-status");
    if (!(await librarySetting("enableLocalSharing", true))) {
      status.textContent = "手机访问已关闭：请先勾选“允许已配对的手机访问媒体库”并保存设置。";
      return;
    }
    try {
      const result = await window.API.runServerTool("mobile_info", {});
      if (!result?.success) throw new Error(result?.error || "无法启动服务");
      state.serverPort = result.data.port;
      document.getElementById("set-server-port").textContent = "端口 " + state.serverPort;
      document.getElementById("set-server-url").textContent = result.data.url;
      const qr = document.getElementById("set-server-qr");
      qr.src = result.data.qrDataUrl;
      document.getElementById("set-server-info").classList.remove("hidden");
      status.textContent = "服务已启动；手机扫描二维码打开，再输入应用中显示的配对码。";
    } catch (error) { status.textContent = "启动失败：" + error.message; }
  };
  document.getElementById("set-server").onclick = showMobileInfo;
  document.getElementById("set-server-show").onclick = showMobileInfo;
  document.getElementById("set-pair-approve").onclick = async () => {
    const code = document.getElementById("set-pair-code").value.trim();
    if (!/^\d{6}$/.test(code)) { toast("请输入手机上显示的 6 位配对码"); return; }
    // 批准前先显示请求方的设备名、型号和 IP，避免误批准陌生设备。
    const pending = await window.API.runServerTool("list_pending_pairings", {});
    const record = (pending?.data || []).find((item) => item.code === code);
    if (!record) { toast("没有找到这个配对码对应的请求，可能已过期，请在手机上重新发起"); return; }
    const details = [
      "设备名称：" + (record.deviceName || "未知设备"),
      record.deviceModel ? "设备型号：" + record.deviceModel : "",
      record.remoteAddress ? "来源 IP：" + record.remoteAddress : "",
    ].filter(Boolean).join("\n");
    confirmModal({
      title: "批准这台设备访问媒体库？",
      text: details + "\n\n请确认这是你自己的设备。",
      ok: "批准",
      onOk: async () => {
        const result = await window.API.runServerTool("approve_pairing", { code });
        toast(result?.success ? "已批准配对" : "配对失败：" + (result?.error || "未知错误"));
        if (result?.success) {
          document.getElementById("set-pair-code").value = "";
          await loadPairedDevices();
        }
      },
    });
  };
  document.getElementById("set-devices-refresh").onclick = () => loadPairedDevices();
  const depStatus = document.getElementById("set-dep-status");
  const depButtons = [...document.querySelectorAll("#set-check-deps, #set-install-ytdlp, #set-install-ffmpeg, #set-install-deno")];
  let dependencyBusy = "";
  const setDependencyBusy = (key) => {
    dependencyBusy = key;
    for (const button of depButtons) button.disabled = Boolean(key);
  };
  const dependencyProgress = (label, value) => {
    if (dependencyBusy === "") return;
    if (typeof value === "number" && value >= 0) depStatus.textContent = "正在下载 " + label + "：" + Math.round(value) + "%";
    else if (value && typeof value === "object" && Number.isFinite(Number(value.percent))) depStatus.textContent = "正在下载 " + label + "：" + Math.round(Number(value.percent)) + "%";
  };
  window.API.onYtdlpInstallProgress((value) => {
    if (dependencyBusy === "yt-dlp") dependencyProgress("yt-dlp", value);
    else if (dependencyBusy === "deno") dependencyProgress("Deno", value);
  });
  window.API.onFfmpegDownloadStatus((value) => {
    if (dependencyBusy === "ffmpeg") dependencyProgress("FFmpeg", value);
  });
  const dependencyReady = async (fn) => {
    try { const value = await fn(); return value === true || Boolean(value?.ok); } catch { return false; }
  };
  const runDependencyInstall = async (key, label, action, verify) => {
    if (dependencyBusy) return;
    setDependencyBusy(key);
    depStatus.textContent = "正在安装 " + label + "…";
    try {
      const result = await action();
      if (!result || result.ok === false) throw new Error(result?.error || "安装未完成");
      depStatus.textContent = "正在验证 " + label + "…";
      if (verify && !(await verify())) throw new Error(label + " 已下载，但验证未通过");
      depStatus.textContent = "✓ " + label + " 已就绪" + (result.filePath ? "：" + result.filePath : "");
      toast(label + " 安装完成");
    } catch (error) {
      depStatus.textContent = label + " 安装失败：" + String(error.message || error).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, "");
    } finally { setDependencyBusy(""); }
  };
  document.getElementById("set-check-deps").onclick = async () => {
    depStatus.textContent = "检查中…";
    const [ytdlp, ffmpeg] = await Promise.all([
      dependencyReady(() => window.API.verifyYtdlp()),
      dependencyReady(() => window.API.verifyFfmpeg()),
    ]);
    depStatus.textContent = "yt-dlp：" + (ytdlp ? "可用" : "不可用") + " · FFmpeg：" + (ffmpeg ? "可用" : "不可用");
  };
  document.getElementById("set-install-ytdlp").onclick = () => runDependencyInstall("yt-dlp", "yt-dlp", () => window.API.installYtdlp(), () => dependencyReady(() => window.API.verifyYtdlp()));
  document.getElementById("set-install-ffmpeg").onclick = () => runDependencyInstall("ffmpeg", "FFmpeg", () => window.API.downloadFFmpeg(), () => dependencyReady(() => window.API.verifyFfmpeg()));
  document.getElementById("set-install-deno").onclick = () => runDependencyInstall("deno", "Deno", () => window.API.installDeno(), () => true);
  document.getElementById("set-deps-doc").onclick = () => window.API.navigate("local:///docs/dependencies.html");
  document.getElementById("set-changelog").onclick = () => window.API.navigate("local:///docs/changelog.html");
  document.getElementById("set-open-home").onclick = () => window.API.openVesperHome();
}

/* ---------- 事件绑定与启动 ---------- */
async function submitLibraryUrl(url) {
  const configName = document.getElementById("config").value || "default-configuration";
  const config = configName === "default-configuration" ? state.config : await window.API.loadConfigQuiet(configName);
  const built = await window.API.buildArgs(config);
  await window.API.download(url, built.args, built.metadata_args, configName, false, built.prescript, built.postscript);
  document.getElementById("lib-search").value = "";
  toast("已从媒体库搜索框加入下载队列");
}

function saveLibraryViewState() {
  try {
    localStorage.setItem("vesper-library-view", JSON.stringify({
      search: state.lib.search,
      type: state.lib.type,
      source: state.lib.source,
      group: state.lib.group,
      tag: state.lib.tag,
      category: state.lib.category,
      favOnly: state.lib.favOnly,
      missingOnly: state.lib.missingOnly,
      sort: state.lib.sort,
      dir: state.lib.dir,
      view: state.lib.view,
    }));
  } catch {}
}

function restoreLibraryViewState() {
  try {
    const saved = JSON.parse(localStorage.getItem("vesper-library-view") || "null");
    if (!saved || typeof saved !== "object") return;
    for (const key of ["search", "type", "source", "group", "tag", "category", "sort", "dir", "view"]) {
      if (typeof saved[key] === "string") state.lib[key] = saved[key];
    }
    for (const key of ["favOnly", "missingOnly"]) if (typeof saved[key] === "boolean") state.lib[key] = saved[key];
    const controls = [
      ["lib-search", state.lib.search], ["lib-type", state.lib.type], ["lib-source", state.lib.source],
      ["lib-group", state.lib.group], ["lib-sort", state.lib.sort], ["lib-dir", state.lib.dir],
    ];
    for (const [id, value] of controls) { const node = document.getElementById(id); if (node) node.value = value; }
    const fav = document.getElementById("lib-fav"); if (fav) fav.checked = state.lib.favOnly;
    const missing = document.getElementById("lib-missing"); if (missing) missing.checked = state.lib.missingOnly;
    if (state.lib.view === "list") {
      document.getElementById("lib-grid")?.classList.remove("active");
      document.getElementById("lib-list")?.classList.add("active");
    }
  } catch {}
}

function bindLibraryControls() {
  const q = state.lib;
  const debounced = (fn, ms) => { let t; return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); }; };
  document.getElementById("lib-search").addEventListener("input", debounced(async () => {
    const text = value("lib-search");
    if (/^https?:\/\//i.test(text.trim()) && await librarySetting("fowardUrlToDownloader", false)) {
      await submitLibraryUrl(text.trim());
      return;
    }
    q.search = text; q.page = 1; saveLibraryViewState(); loadLibrary();
  }, 350));
  document.getElementById("lib-type").onchange = () => { q.type = value("lib-type"); q.page = 1; saveLibraryViewState(); loadLibrary(); };
  document.getElementById("lib-source").onchange = () => { q.source = value("lib-source"); q.page = 1; saveLibraryViewState(); loadLibrary(); };
  document.getElementById("lib-group").onchange = () => { q.group = value("lib-group"); q.page = 1; saveLibraryViewState(); loadLibrary(); };
  document.getElementById("lib-tag").onchange = () => { q.tag = value("lib-tag"); q.page = 1; saveLibraryViewState(); loadLibrary(); };
  document.getElementById("lib-cat").onchange = () => { q.category = value("lib-cat"); q.page = 1; saveLibraryViewState(); loadLibrary(); };
  document.getElementById("lib-sort").onchange = () => { q.sort = value("lib-sort"); saveLibraryViewState(); loadLibrary(); };
  document.getElementById("lib-dir").onchange = () => { q.dir = value("lib-dir"); saveLibraryViewState(); loadLibrary(); };
  document.getElementById("lib-fav").onchange = () => { q.favOnly = checked("lib-fav"); q.page = 1; saveLibraryViewState(); loadLibrary(); };
  document.getElementById("lib-missing").onchange = () => { q.missingOnly = checked("lib-missing"); q.page = 1; saveLibraryViewState(); loadLibrary(); };
  document.getElementById("lib-grid").onclick = () => { q.view = "grid"; setActiveSeg("lib-grid", "lib-list"); saveLibraryViewState(); renderLibrary(); };
  document.getElementById("lib-list").onclick = () => { q.view = "list"; setActiveSeg("lib-list", "lib-grid"); saveLibraryViewState(); renderLibrary(); };
  document.getElementById("lib-scan-missing").onclick = () => openRelocationScan();
  document.getElementById("lib-localize-thumbs").onclick = () => confirmModal({
    title: "本地化缩略图",
    text: "将媒体库中仍指向远程视频平台的缩略图下载到本地，之后无需联网也能显示。只处理当前媒体库条目，不上传任何数据。",
    ok: "开始",
    onOk: async () => {
      toast("正在本地化缩略图…", 3000);
      window.API.onThumbnailLocalizationProgress?.((progress) => toast("正在本地化缩略图 " + progress.completed + "/" + progress.total + "…", 3000));
      try {
        const result = await window.API.runLibraryTool("LocalizeThumbnails");
        toast("缩略图本地化完成：成功 " + result.localized + "，失败 " + result.failed + "，跳过 " + result.skipped, 5000);
        await loadLibrary();
      } catch (error) {
        toast("缩略图本地化失败：" + error.message, 5000);
      } finally {
        window.API.removeOnThumbnailLocalizationProgress?.();
      }
    }
  });
  document.getElementById("lib-select-toggle").onclick = () => {
    state.lib.selecting = !state.lib.selecting;
    if (!state.lib.selecting) state.lib.selected.clear();
    updateBulkBar();
    renderLibrary();
  };
  document.getElementById("lib-bulk-clear").onclick = () => {
    state.lib.selected.clear();
    state.lib.selecting = false;
    updateBulkBar();
    renderLibrary();
  };
  document.getElementById("lib-bulk-select-page").onclick = selectCurrentPage;
  document.getElementById("lib-bulk-check").onclick = bulkCheckFiles;
  document.getElementById("lib-bulk-tags").onclick = () => openBulkTags();
  document.getElementById("lib-bulk-fav").onclick = () => bulkUpdate({ is_favorite: 1 });
  document.getElementById("lib-bulk-unfav").onclick = () => bulkUpdate({ is_favorite: 0 });
  document.getElementById("lib-bulk-relocate").onclick = bulkRelocate;
  document.getElementById("lib-bulk-remove").onclick = () => {
    const count = state.lib.selected.size;
    if (!count) return;
    confirmModal({ title: "批量移出媒体库", text: "仅移除 " + count + " 条管理记录，不删除磁盘文件。", ok: "移出", danger: true, onOk: async () => {
      await window.API.removeItemsByHash([...state.lib.selected]);
      state.lib.selected.clear();
      state.lib.selecting = false;
      await loadLibrary();
    } });
  };
  document.getElementById("lib-import").onclick = () => importMedia();
  bindLibraryDrop();
  document.getElementById("lib-refresh").onclick = () => { loadLibraryFacets(); loadLibrary(); };
  document.getElementById("lib-prev").onclick = () => { if (q.page > 1) { q.page--; loadLibrary(); } };
  document.getElementById("lib-prev").disabled = true;
  document.getElementById("lib-next").onclick = () => {
    const canNext = q.group === "none" ? q.page * q.pageSize < q.total : q.page < (q.groupPages || 1);
    if (canNext) { q.page++; loadLibrary(); }
  };
  document.getElementById("lib-modal").addEventListener("click", (event) => {
    if (event.target.id === "lib-modal") event.target.classList.add("hidden");
  });
  document.addEventListener("keydown", (event) => {
    const action = window.Shortcuts.resolveShortcut(event);
    if (!action) return;
    if (action === "close") { document.getElementById("lib-modal").classList.add("hidden"); closeDetail(); return; }
    if (action === "focus-url") { event.preventDefault(); showView("downloads"); document.getElementById("url").focus(); return; }
    if (action === "submit-url") { event.preventDefault(); showView("downloads"); if (document.getElementById("url").value.trim()) document.getElementById("download-form").requestSubmit(); return; }
    if (action === "select-page") {
      if (!state.lib.selecting) return;
      event.preventDefault();
      selectCurrentPage();
      return;
    }
    if (action === "focus-library-search") {
      if (document.querySelector(".view.active")?.id !== "library") return;
      event.preventDefault(); document.getElementById("lib-search").focus(); return;
    }
    if (action === "open-last-log") {
      event.preventDefault();
      const items = Object.values(state.downloads);
      if (!items.length) { toast("当前没有下载任务"); return; }
      window.API.openLog(items[items.length - 1].metadata?.id);
      return;
    }
    if (action.startsWith("view-")) { event.preventDefault(); showView(action.slice(5)); }
  });
}

function value(id) { return document.getElementById(id).value; }
function checked(id) { return document.getElementById(id).checked; }
function setActiveSeg(activeId, otherId) {
  document.getElementById(activeId).classList.add("active");
  document.getElementById(otherId).classList.remove("active");
}

/* ---------- 播放器 / 日志窗口路由 ---------- */
async function playerPage(hash) {
  document.body.innerHTML = `<style>
    #player-root { height: 100vh; display: flex; flex-direction: column; background: #000; color: #e6e9ef; font: 13px/1.4 "Segoe UI", "Microsoft YaHei", sans-serif; }
    #player-bar { display: flex; align-items: center; gap: 8px; padding: 8px 12px; background: #12151c; border-bottom: 1px solid #242a35; -webkit-app-region: drag; }
    #player-title { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-weight: 600; }
    #player-time { color: #98a0ad; font-variant-numeric: tabular-nums; white-space: nowrap; }
    #player-bar select, #player-bar button { -webkit-app-region: no-drag; background: #1b2029; color: #e6e9ef; border: 1px solid #2a2f3a; border-radius: 6px; padding: 4px 8px; }
    #player-bar button:hover { border-color: #4f8cff; }
    #player-bar button:disabled { opacity: .45; }
    #player-autonext-wrap { -webkit-app-region: no-drag; display: flex; align-items: center; gap: 4px; color: #98a0ad; white-space: nowrap; }
    #player-autonext-wrap input { accent-color: #4f8cff; }
    #player-queue-info { color: #98a0ad; font-variant-numeric: tabular-nums; white-space: nowrap; }
    #player-stage { flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center; position: relative; }
    #player-stage video { width: 100%; height: 100%; background: #000; }
    #player-stage audio { width: 86%; }
    #player-stage img { max-width: 100%; max-height: 100%; object-fit: contain; }
    #player-error { color: #98a0ad; padding: 24px; text-align: center; }
    .hidden { display: none !important; }
  </style><div id="player-root">
    <div id="player-bar">
      <span id="player-title"></span>
      <span id="player-time"></span>
      <button id="player-prev" class="hidden" title="上一条 (Shift+P)">上一条</button>
      <button id="player-next" class="hidden" title="下一条 (Shift+N)">下一条</button>
      <span id="player-queue-info" class="hidden"></span>
      <label id="player-autonext-wrap" class="hidden" title="播放结束后自动播放下一条"><input type="checkbox" id="player-autonext" checked /> 连播</label>
      <select id="player-rate" title="播放速度"></select>
      <select id="player-subs" class="hidden" title="字幕"></select>
      <button id="player-pip" class="hidden" title="画中画">画中画</button>
      <button id="player-full" title="全屏 (F)">全屏</button>
      <button id="player-close" title="关闭">关闭</button>
    </div>
    <div id="player-stage"></div>
  </div>`;
  const root = document.getElementById("player-root");
  const stage = document.getElementById("player-stage");
  const queueState = { items: [], index: -1, autonext: localStorage.getItem("vesper-player-autonext") !== "0" };
  const autonextInput = document.getElementById("player-autonext");
  autonextInput.checked = queueState.autonext;
  autonextInput.onchange = () => {
    queueState.autonext = autonextInput.checked;
    localStorage.setItem("vesper-player-autonext", queueState.autonext ? "1" : "0");
  };
  const prevButton = document.getElementById("player-prev");
  const nextButton = document.getElementById("player-next");
  const queueInfo = document.getElementById("player-queue-info");
  const autonextWrap = document.getElementById("player-autonext-wrap");
  const rates = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
  const storedRate = Number(localStorage.getItem("vesper-player-rate") || "1");
  const initialRate = rates.includes(storedRate) ? storedRate : 1;
  const rateSelect = document.getElementById("player-rate");
  for (const value of rates) rateSelect.append(new Option(value + "×", String(value), false, value === initialRate));
  const timeLabel = document.getElementById("player-time");
  let navigationToken = 0;
  let activeMedia = null;

  const updateQueueUi = () => {
    const total = queueState.items.length;
    const position = queueState.index + 1;
    const hasQueue = total > 1 && position > 0;
    prevButton.classList.toggle("hidden", !hasQueue);
    nextButton.classList.toggle("hidden", !hasQueue);
    queueInfo.classList.toggle("hidden", !hasQueue);
    autonextWrap.classList.toggle("hidden", !hasQueue);
    if (hasQueue) queueInfo.textContent = position + " / " + total;
    prevButton.disabled = !hasQueue || queueState.index <= 0;
    nextButton.disabled = !hasQueue || queueState.index >= total - 1;
  };

  const navigate = (step) => {
    const target = queueState.items[queueState.index + step];
    if (target) loadCurrent(target.hash);
  };
  prevButton.onclick = () => navigate(-1);
  nextButton.onclick = () => navigate(1);

  async function loadCurrent(hash) {
    const token = ++navigationToken;
    const item = await fetchViaEvent(
      () => window.API.getLibraryItem(hash),
      (h) => window.API.onLibraryItemFetched(h),
      () => window.API.removeOnLibraryItemFetched(),
      (value) => value,
    );
    if (token !== navigationToken) return;
    if (!item || !item.filename) {
      stage.innerHTML = '<p id="player-error">未找到媒体条目。</p>';
      return;
    }
    const queue = await window.API.getPlaybackQueue(hash).catch(() => []);
    if (token !== navigationToken) return;
    queueState.items = Array.isArray(queue) && queue.length ? queue : [{ hash: item.hash, title: item.title, filename: item.filename }];
    queueState.index = queueState.items.findIndex((entry) => entry.hash === hash);
    updateQueueUi();

    const title = item.title || item.filename;
    document.title = title;
    document.getElementById("player-title").textContent = title;
    activeMedia = null;
    const src = fileUrl(item.filename);
    const kind = mediaKind(item.filename);
    timeLabel.classList.remove("hidden");
    rateSelect.classList.remove("hidden");
    document.getElementById("player-subs").classList.add("hidden");
    document.getElementById("player-pip").classList.add("hidden");
    stage.replaceChildren();

    if (kind === "image") {
      const img = document.createElement("img");
      img.alt = "";
      img.src = src;
      img.onerror = () => { stage.innerHTML = '<p id="player-error">无法加载图片</p>'; };
      stage.append(img);
      rateSelect.classList.add("hidden");
      timeLabel.classList.add("hidden");
      timeLabel.textContent = "";
      return;
    }

    const media = document.createElement(kind === "audio" ? "audio" : "video");
    media.controls = true;
    media.autoplay = true;
    media.playsInline = true;
    media.src = src;
    media.playbackRate = Number(rateSelect.value) || 1;
    media.onerror = () => { stage.innerHTML = '<p id="player-error">无法加载文件：<br>' + esc(item.filename) + "</p>"; };
    stage.append(media);
    activeMedia = media;
    rateSelect.onchange = () => {
      media.playbackRate = Number(rateSelect.value) || 1;
      localStorage.setItem("vesper-player-rate", rateSelect.value);
    };
    const updateTime = () => {
      const total = Number(media.duration) || 0;
      const current = Number(media.currentTime) || 0;
      timeLabel.textContent = fmtDuration(current) + (total ? " / " + fmtDuration(total) : "");
    };
    media.addEventListener("timeupdate", updateTime);
    media.addEventListener("loadedmetadata", updateTime);
    media.addEventListener("ended", () => {
      if (queueState.autonext) navigate(1);
    });
    updateTime();

    if (kind === "video") {
      const pipButton = document.getElementById("player-pip");
      if (media.requestPictureInPicture) {
        pipButton.classList.remove("hidden");
        pipButton.onclick = () => media.requestPictureInPicture().catch(() => {});
      }
      window.API.getSubtitleTracks(item.id).then((tracks) => {
        if (token !== navigationToken || !media.isConnected) return;
        const usable = (Array.isArray(tracks) ? tracks : []).filter((track) => Array.isArray(track.cues) && track.cues.length);
        if (!usable.length) return;
        const select = document.getElementById("player-subs");
        select.replaceChildren();
        select.classList.remove("hidden");
        select.append(new Option("字幕：关闭", "-1", true, true));
        const elements = [];
        for (let index = 0; index < usable.length; index++) {
          const track = usable[index];
          const element = document.createElement("track");
          element.kind = "subtitles";
          element.label = track.lang + (track.source ? " · " + track.source : "");
          element.srclang = track.lang || "und";
          element.src = window.PlayerTools.dataUrlForVtt(track.cues);
          media.append(element);
          elements.push(element);
          select.append(new Option(element.label, String(index)));
        }
        select.onchange = () => {
          const selected = Number(select.value);
          elements.forEach((element, index) => {
            try { element.track.mode = index === selected ? "showing" : "disabled"; } catch {}
          });
        };
      }).catch(() => {});
    }
  }

  document.getElementById("player-close").onclick = () => window.close();
  const toggleFullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else root.requestFullscreen?.().catch(() => {});
  };
  document.getElementById("player-full").onclick = toggleFullscreen;
  await loadCurrent(hash);

  document.addEventListener("keydown", (event) => {
    const target = event.target;
    if (target && typeof target.closest === "function" && target.closest("select,button,input,textarea")) return;
    const key = event.key.toLowerCase();
    const media = activeMedia;
    if (event.code === "Space") {
      event.preventDefault();
      if (!media) return;
      if (media.paused) media.play().catch(() => {});
      else media.pause();
    } else if (event.key === "ArrowLeft") {
      if (!media) return;
      event.preventDefault();
      media.currentTime = Math.max(0, media.currentTime - (event.shiftKey ? 30 : 5));
    } else if (event.key === "ArrowRight") {
      if (!media) return;
      event.preventDefault();
      media.currentTime = media.currentTime + (event.shiftKey ? 30 : 5);
    } else if (event.key === "ArrowUp") {
      if (!media) return;
      event.preventDefault();
      media.volume = Math.min(1, media.volume + 0.05);
    } else if (event.key === "ArrowDown") {
      if (!media) return;
      event.preventDefault();
      media.volume = Math.max(0, media.volume - 0.05);
    } else if (key === "m") {
      if (!media) return;
      media.muted = !media.muted;
    } else if (key === "f") {
      toggleFullscreen();
    } else if (key === "n" && event.shiftKey) {
      event.preventDefault();
      navigate(1);
    } else if (key === "p" && event.shiftKey) {
      event.preventDefault();
      navigate(-1);
    } else if (event.key === "Escape" && document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
  });
}

function logPage(id) {
  document.body.innerHTML = '<main style="font:14px/1.6 sans-serif;padding:16px"><h2>下载日志</h2><pre id="log" style="white-space:pre-wrap"></pre></main>';
  const render = async () => {
    const items = await window.API.getDownloadState();
    const item = (items || []).find((it) => it.metadata?.id === id);
    document.querySelector("#log").textContent = (item && item.log && item.log.join("\n")) || "（无日志）";
  };
  render();
  window.API.onDownloadStatus(render);
}

/* ---------- 启动 ---------- */
async function boot() {
  const route = new URLSearchParams(location.search);
  if (route.get("page") === "player") { await playerPage(route.get("value")); return; }
  if (route.get("log") !== null || route.get("page") === "log") { logPage(route.get("value")); return; }

  state.config = await window.API.loadConfigQuiet("default-configuration");
  state.configs = ["default-configuration", ...((await window.API.loadAvailableConfigs()) || []).filter((name) => name !== "default-configuration")];
  for (const select of [document.getElementById("config"), document.getElementById("sub-config")]) {
    if (!select) continue;
    select.replaceChildren(new Option("default-configuration", "default-configuration"));
    for (const name of state.configs) if (name !== "default-configuration") select.append(new Option(name, name));
  }
  for (const item of (await window.API.getDownloadState()) || []) state.downloads[item.metadata.id] = item;
  renderDownloads();
  renderToolOptions();
  document.getElementById("tool-cancel").disabled = true;
  bindDownloadControls();
  bindAboutAction();
  bindLibraryControls();
  bindToolControls();
  bindSubscriptionControls();
  bindSettingsControls();
  document.querySelectorAll("#main-nav [data-view]").forEach((button) => button.onclick = () => showView(button.dataset.view));
  document.querySelector(".topbar-actions button[data-view]").onclick = () => showView("settings");
  document.getElementById("win-minimize").onclick = () => window.API.minimizeApp();
  document.getElementById("win-maximize").onclick = () => window.API.maximizeApp();
  document.getElementById("win-close").onclick = () => window.API.quitApp();

  window.API.onDownloadStatus((item) => {
    state.downloads[item.metadata.id] = item;
    renderDownloads();
    if (item.state === "complete") loadLibrary();
  });
  const pendingProgress = new Map();
  let progressFrame = 0;
  window.API.onDownloadProgress((progress) => {
    const id = progress?.metadata?.id;
    if (!id) return;
    pendingProgress.set(id, progress);
    if (progressFrame) return;
    progressFrame = requestAnimationFrame(() => {
      progressFrame = 0;
      const list = document.getElementById("download-list");
      for (const [key, update] of pendingProgress) {
        const item = state.downloads[key];
        // 已经结束的任务不再接受进度，避免旧进度覆盖最终状态。
        if (!item || ["complete", "error", "canceled", "paused"].includes(item.state)) continue;
        item.state = update.state;
        item.status = { ...item.status, ...update.status };
        const card = list.querySelector('[data-id="' + CSS.escape(String(key)) + '"]');
        if (card) updateDownloadProgress(card, item);
      }
      pendingProgress.clear();
    });
  });
  window.API.onDownloadError((error) => { const info = window.VesperErrors.describeError(error); toast(info.message + "：" + info.hint, 5000); });
  window.API.onSubscriptionsLoaded((items) => {
    if (!Array.isArray(items)) return;
    state.subscriptions = items;
    if (document.querySelector(".view.active")?.id === "subscriptions") renderSubscriptions();
  });
  window.API.onLibraryItemImported(() => loadLibrary());
  window.API.onLibraryItemUpdated((item) => {
    const index = state.lib.items.findIndex((it) => it.hash === item.hash);
    if (index >= 0) { state.lib.items[index] = item; renderLibrary(); }
    if (state.detailHash === item.hash) openDetail(item);
  });
  window.API.onItemRemoved((hash) => {
    state.lib.items = state.lib.items.filter((it) => it.hash !== hash);
    if (state.detailHash === hash) closeDetail();
    renderLibrary();
  });

  document.getElementById("download-form").onsubmit = async (event) => {
    event.preventDefault();
    await parsePreview();
  };
  document.getElementById("dl-batch-toggle").onclick = () => {
    const panel = document.getElementById("dl-batch");
    panel.classList.toggle("hidden");
    if (!panel.classList.contains("hidden")) document.getElementById("dl-batch-text").focus();
  };
  document.getElementById("dl-batch-clear").onclick = () => {
    document.getElementById("dl-batch-text").value = "";
    document.getElementById("dl-batch-status").textContent = "";
    state.batch.results = [];
  };
  document.getElementById("dl-batch-parse").onclick = parseBatch;
  document.getElementById("dl-preview-close").onclick = closePreview;
  document.getElementById("dl-preview-cancel").onclick = () => {
    state.batch.cancelled = true;
    document.getElementById("dl-batch-status").textContent = "正在取消解析…";
  };
  document.getElementById("dl-preview-select-all").onclick = () => {
    for (const entry of (state.preview?.entries || [])) entry.selected = true;
    state.preview && (state.preview.batchResults || []).forEach((result) => { result.selected = true; });
    renderPreview();
  };
  document.getElementById("dl-preview-select-none").onclick = () => {
    for (const entry of (state.preview?.entries || [])) entry.selected = false;
    state.preview && (state.preview.batchResults || []).forEach((result) => { result.selected = false; });
    renderPreview();
  };
  document.getElementById("dl-preview-add").onclick = addPreviewToQueue;

  restoreLibraryViewState();
  await loadLibraryFacets();
  await loadLibrary();
  try {
    const last = window.API.getItem("vesper-last-view") || localStorage.getItem("vesper-last-view");
    if (last === "library" && await librarySetting("reopenLastLibraryQueue", false)) showView("library");
  } catch {}
}

boot();



