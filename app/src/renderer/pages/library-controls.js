"use strict";

// 媒体库工具栏与快捷键：导入、搜索框直接下载、视图状态保存与恢复、控件绑定。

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
  const filterToggle = document.getElementById("lib-filter-toggle");
  const filterPanel = document.getElementById("lib-filter-panel");
  const moreToggle = document.getElementById("lib-more-toggle");
  const morePanel = document.getElementById("lib-more-panel");
  if (filterToggle && filterPanel) {
    filterToggle.onclick = () => {
      const open = !filterPanel.classList.toggle("hidden");
      filterToggle.setAttribute("aria-expanded", open ? "true" : "false");
      filterToggle.classList.toggle("active", open);
    };
  }
  if (moreToggle && morePanel) {
    moreToggle.onclick = (event) => {
      event.stopPropagation();
      const open = !morePanel.classList.toggle("hidden");
      moreToggle.setAttribute("aria-expanded", open ? "true" : "false");
    };
    morePanel.addEventListener("click", () => {
      morePanel.classList.add("hidden");
      moreToggle.setAttribute("aria-expanded", "false");
    });
    document.addEventListener("click", (event) => {
      if (!morePanel.classList.contains("hidden") && !morePanel.contains(event.target) && event.target !== moreToggle) {
        morePanel.classList.add("hidden");
        moreToggle.setAttribute("aria-expanded", "false");
      }
    });
  }
  const clearFiltersBtn = document.getElementById("lib-clear-filters");
  if (clearFiltersBtn) {
    clearFiltersBtn.onclick = () => {
      q.type = "all"; q.source = "all"; q.group = "none"; q.tag = ""; q.category = ""; q.favoriteOnly = false; q.missingOnly = false; q.page = 1;
      for (const [id, val] of [["lib-type", "all"], ["lib-source", "all"], ["lib-group", "none"], ["lib-tag", ""], ["lib-cat", ""]]) {
        const node = document.getElementById(id);
        if (node) node.value = val;
      }
      const fav = document.getElementById("lib-fav"); if (fav) fav.checked = false;
      const mis = document.getElementById("lib-missing"); if (mis) mis.checked = false;
      saveLibraryViewState();
      renderActiveFilterChips();
      loadLibrary();
    };
  }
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
    if (state.detailHash && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
      const activeEl = document.activeElement;
      if (!activeEl || !["INPUT", "TEXTAREA", "SELECT"].includes(activeEl.tagName)) {
        const items = state.lib.items || [];
        const currentIdx = items.findIndex((it) => it.hash === state.detailHash);
        if (currentIdx >= 0 && items.length > 1) {
          event.preventDefault();
          const delta = (event.key === "ArrowLeft" || event.key === "ArrowUp") ? -1 : 1;
          const nextIdx = (currentIdx + delta + items.length) % items.length;
          openDetail(items[nextIdx]);
          return;
        }
      }
    }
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

function renderActiveFilterChips() {
  const bar = document.getElementById("lib-active-filters");
  const chipsBox = document.getElementById("lib-active-chips");
  const badge = document.getElementById("lib-filter-count");
  if (!bar || !chipsBox) return;
  const q = state.lib;
  const active = [];
  const labels = {
    type: { video: "视频", audio: "音频", image: "图片 / GIF" },
    source: { download: "下载所得", local: "本地导入", derived: "处理生成" },
    group: { createdAt: "按添加日期", uploader: "按上传者", tag: "按标签", playlist: "按播放列表" },
  };
  if (q.type && q.type !== "all") active.push({ label: "类型：" + (labels.type[q.type] || q.type), reset: () => { q.type = "all"; const n = document.getElementById("lib-type"); if (n) n.value = "all"; } });
  if (q.source && q.source !== "all") active.push({ label: "来源：" + (labels.source[q.source] || q.source), reset: () => { q.source = "all"; const n = document.getElementById("lib-source"); if (n) n.value = "all"; } });
  if (q.group && q.group !== "none") active.push({ label: "分组：" + (labels.group[q.group] || q.group), reset: () => { q.group = "none"; const n = document.getElementById("lib-group"); if (n) n.value = "none"; } });
  if (q.tag) active.push({ label: "标签：" + q.tag, reset: () => { q.tag = ""; const n = document.getElementById("lib-tag"); if (n) n.value = ""; } });
  if (q.category) active.push({ label: "分类：" + q.category, reset: () => { q.category = ""; const n = document.getElementById("lib-cat"); if (n) n.value = ""; } });
  if (q.favoriteOnly) active.push({ label: "仅收藏", reset: () => { q.favoriteOnly = false; const n = document.getElementById("lib-fav"); if (n) n.checked = false; } });
  if (q.missingOnly) active.push({ label: "仅缺失", reset: () => { q.missingOnly = false; const n = document.getElementById("lib-missing"); if (n) n.checked = false; } });

  const panelCount = active.filter((entry) => !entry.label.startsWith("类型：")).length;
  if (badge) {
    badge.textContent = String(panelCount);
    badge.classList.toggle("hidden", panelCount === 0);
  }
  chipsBox.replaceChildren();
  for (const entry of active) {
    const chip = el('<span class="lib-filter-chip"></span>');
    chip.append(document.createTextNode(entry.label));
    const btn = el('<button type="button" class="lib-filter-chip-x" aria-label="移除筛选 ' + esc(entry.label) + '"></button>');
    btn.innerHTML = window.VesperIcons ? window.VesperIcons.iconSvg("x", { size: 11 }) : "x";
    btn.onclick = () => {
      entry.reset();
      q.page = 1;
      saveLibraryViewState();
      renderActiveFilterChips();
      loadLibrary();
    };
    chip.append(btn);
    chipsBox.append(chip);
  }
  bar.classList.toggle("hidden", active.length === 0);
}
window.renderActiveFilterChips = renderActiveFilterChips;
