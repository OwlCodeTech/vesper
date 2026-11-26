"use strict";

// 媒体库页：数据加载、网格/列表渲染、详情、批量操作、导入与工具栏控件。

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
  window.renderActiveFilterChips?.();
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
    const card = el('<article class="lib-card' + (item.file_missing ? " missing" : "") + (q.selected.has(item.hash) ? " selected" : "") + (item.source_hash ? " derived" : "") + '" data-hash="' + esc(item.hash) + '" tabindex="0"></article>');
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
      thumb.replaceChildren(window.VesperIcons.icon(kind === "audio" ? "music" : kind === "image" ? "image" : "play", { size: 24 }));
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
        else { thumb.style.backgroundImage = ""; thumb.replaceChildren(window.VesperIcons.icon("play", { size: 24 })); }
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
      const play = el('<button class="lib-mini" title="播放" aria-label="播放">' + window.VesperIcons.iconSvg("play", { size: 12 }) + "</button>");
      play.onclick = (event) => { event.stopPropagation(); window.API.openPlayer(item.hash); };
      row.append(play);
    }
    const star = el('<button class="lib-star' + (item.is_favorite ? " on" : "") + '" title="收藏" aria-label="收藏">' + window.VesperIcons.iconSvg("star", { size: 15, filled: Boolean(item.is_favorite) }) + "</button>");
    star.onclick = (event) => { event.stopPropagation(); toggleFavorite(item); };
    row.append(star);
    for (const tag of (item.tags || []).slice(0, 3)) row.append(el('<span class="lib-chip">' + esc(tag) + "</span>"));
    body.append(row);
    card.append(body);
    card.onclick = async (event) => {
      if (event.target.closest("button,input")) return;
      if (event.ctrlKey || event.metaKey || event.shiftKey) {
        q.selecting = true;
        if (event.shiftKey && q.lastSelectedHash) {
          const hashes = (q.items || []).map((it) => it.hash);
          const from = hashes.indexOf(q.lastSelectedHash);
          const to = hashes.indexOf(item.hash);
          if (from >= 0 && to >= 0) {
            for (let idx = Math.min(from, to); idx <= Math.max(from, to); idx++) q.selected.add(hashes[idx]);
          }
        } else {
          toggleSelect(item.hash, !q.selected.has(item.hash));
        }
        q.lastSelectedHash = item.hash;
        updateBulkBar();
        renderLibrary();
        return;
      }
      if (q.selecting) { const next = !q.selected.has(item.hash); toggleSelect(item.hash, next); q.lastSelectedHash = item.hash; renderLibrary(); return; }
      if (await librarySetting("viewInLibraryOpensPlayer", false)) window.API.openPlayer(item.hash);
      else openDetail(item);
    };
    card.oncontextmenu = (event) => {
      if (!window.VesperUI?.openContextMenu) return;
      event.preventDefault();
      const menuItems = [];
      if (kind !== "image") menuItems.push({ label: "播放", icon: "play", onClick: () => window.API.openPlayer(item.hash) });
      menuItems.push({ label: "查看详情", icon: "file-text", onClick: () => openDetail(item) });
      if (item.filename) menuItems.push({ label: "在文件夹中显示", icon: "folder-open", onClick: () => window.API.showFile(item.filename) });
      menuItems.push({ label: item.is_favorite ? "取消收藏" : "加入收藏", icon: "star", onClick: () => toggleFavorite(item) });
      menuItems.push({ label: "发送到媒体处理", icon: "scissors", onClick: () => useItemInTool(item) });
      menuItems.push({ separator: true });
      menuItems.push({
        label: "移出媒体库",
        icon: "trash-2",
        danger: true,
        onClick: () => confirmModal({
          title: "移出媒体库",
          text: "仅从 Vesper 移除管理记录，不会删除磁盘文件。",
          ok: "移出",
          danger: true,
          onOk: async () => { await window.API.removeItemsByHash([item.hash]); await loadLibrary(); },
        }),
      });
      window.VesperUI.openContextMenu(event.clientX, event.clientY, menuItems);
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
      thumb.classList.add("censored");
    } else {
      const url = thumbUrl(item);
      if (url) thumb.style.backgroundImage = 'url("' + url + '")';
      else thumb.replaceChildren(window.VesperIcons.icon(kind === "audio" ? "music" : kind === "image" ? "image" : "play", { size: 22 }));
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

async function loadLibrary() {
  const requestId = ++state.lib.requestId;
  state.lib.loaded = true;
  state.lib.dirty = false;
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

let libraryRefreshTimer = null;
function markLibraryDirty() {
  const activeView = window.VesperStore?.app?.get?.().view;
  if (activeView !== "library") {
    state.lib.dirty = true;
    return;
  }
  clearTimeout(libraryRefreshTimer);
  libraryRefreshTimer = setTimeout(() => {
    libraryRefreshTimer = null;
    loadLibraryFacets();
    loadLibrary();
  }, 500);
}

/* 页面入口 */
window.VesperPages.library = {
  async mount() {
    bindLibraryControls();
    window.API.onLibraryItemImported(() => markLibraryDirty());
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

    restoreLibraryViewState();
  },
  async onShow() {
    if (!state.lib.loaded || state.lib.dirty) {
      await loadLibraryFacets();
      await loadLibrary();
    }
  },
};
