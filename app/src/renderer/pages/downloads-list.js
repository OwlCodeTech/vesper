"use strict";

function downloadState(item) { return item.state || "ready"; }

async function playCompletedDownload(item) {
  const filename = item?.metadata?.filename;
  const id = item?.metadata?.id;
  if (!filename && !id) return;
  try {
    if (filename && window.API.openExternal) {
      await window.API.openExternal("local://" + filename);
      return;
    }
    if (filename) await window.API.showFile(filename);
  } catch {
    if (filename) window.API.showFile?.(filename);
  }
}

function openRetryWithConfigModal(item) {
  const box = el('<div class="modal-box"></div>');
  box.append(el("<h3>使用其他配置重试</h3>"));
  const select = el("<select></select>");
  const configs = state.configs && state.configs.length ? state.configs : ["default-configuration"];
  for (const name of configs) {
    const label = window.VesperConfigEditor ? window.VesperConfigEditor.displayConfigName(name) : name;
    select.append(new Option(label, name));
  }
  if (item.configuration && configs.includes(item.configuration)) select.value = item.configuration;
  const form = el('<div class="modal-form"></div>');
  const wrap = el("<label>选择下载配置</label>");
  wrap.append(select);
  form.append(wrap);
  const actions = el('<div class="modal-actions"></div>');
  const cancelBtn = el("<button>取消</button>");
  cancelBtn.onclick = closeModal;
  const okBtn = el('<button class="primary">开始重试</button>');
  okBtn.onclick = async () => {
    const chosen = select.value || "default-configuration";
    closeModal();
    await requeueHistory({ ...item, url: item.metadata?.url || item.url, configuration: chosen });
  };
  actions.append(cancelBtn, okBtn);
  box.append(form, actions);
  showModal(box);
}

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
  const badge = document.getElementById("nav-badge");
  if (badge) badge.textContent = active ? `${active} 个进行中` : "";
  document.getElementById("dl-count").textContent = items.length ? `共 ${items.length} 个任务` : "";
  const readyIds = items.filter((item) => downloadState(item) === "ready").map((item) => String(item.metadata?.id || item.hash));
  list.replaceChildren();
  if (!shown.length) {
    list.append(el('<div class="lib-empty">' + (state.dlSearch ? "没有匹配的下载记录。" : state.dlFilter === "all" ? "还没有下载任务。粘贴链接开始第一个下载。" : "当前筛选下没有任务。") + "</div>"));
    return;
  }
  const seen = new Set();
  for (const item of shown) {
    const id = item.metadata?.id || item.hash;
    const queuePos = readyIds.indexOf(String(id)) + 1;
    const existing = list.querySelector('[data-id="' + esc(id) + '"]');
    if (existing) { updateDownloadCard(existing, item, queuePos); seen.add(String(id)); continue; }
    const card = el('<article class="card dl-card" data-id="' + esc(id) + '" tabindex="0"></article>');
    card.append(el(
      '<div class="dl-row">' +
        '<div class="dl-thumb" aria-hidden="true"></div>' +
        '<div class="dl-body">' +
          '<div class="card-head"><h3></h3><span class="state-badge"></span></div>' +
          '<div class="dl-row-sub muted"></div>' +
          '<div class="dl-progress-line">' +
            '<div class="progress"><div></div></div>' +
            '<div class="meta"></div>' +
          '</div>' +
        '</div>' +
        '<div class="actions dl-row-actions"></div>' +
      '</div>'
    ));
    card.onclick = (event) => {
      if (event.target.closest("button")) return;
      for (const node of list.querySelectorAll(".dl-card.is-selected")) node.classList.remove("is-selected");
      card.classList.add("is-selected");
      state.selectedDownloadId = String(id);
    };
    card.ondblclick = (event) => {
      if (event.target.closest("button")) return;
      const latest = state.downloads[id] || item;
      if (downloadState(latest) === "complete") playCompletedDownload(latest);
    };
    list.append(card);
    updateDownloadCard(card, item, queuePos);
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
function updateDownloadProgress(card, item, queuePos = 0) {
  const displayState = resolveDisplayState(item);
  const percent = Number(item.status?.percent_complete || 0);
  const errorInfo = displayState === "error" ? downloadErrorInfo(item) : null;
  const total = Number(item.status?.total_downloads) || 1;
  const current = Number(item.status?.current_download) || 0;
  const badge = card.querySelector(".state-badge");
  if (badge) {
    badge.textContent = DISPLAY_STATE_LABELS[displayState] || displayState;
    badge.className = "state-badge " + displayState;
  }
  const metaEl = card.querySelector(".meta");
  let metaText = "";
  if (displayState === "ready") {
    metaText = queuePos > 0 ? "等待中（第 " + queuePos + " 个）" : "等待开始…";
  } else if (displayState === "parsing") {
    metaText = "正在获取视频信息…";
  } else if (displayState === "merging") {
    metaText = "正在合并音视频 / 后处理…";
  } else if (displayState === "paused") {
    metaText = ["已暂停", percent ? percent.toFixed(1) + "%" : "", item.status?.total && item.status.total !== "~" ? item.status.total : ""].filter(Boolean).join(" · ");
  } else if (displayState === "complete") {
    metaText = ["已完成", item.status?.total && item.status.total !== "~" ? item.status.total : "", item.metadata?.filename || ""].filter(Boolean).join(" · ");
  } else if (displayState === "error") {
    metaText = errorInfo ? (errorInfo.message + "：" + errorInfo.hint) : "下载失败";
  } else if (displayState === "canceled") {
    metaText = "已取消";
  } else if (displayState === "interrupted") {
    metaText = "上次退出时中断，可重新下载";
  } else {
    metaText = [
      percent ? percent.toFixed(1) + "%" : "正在准备下载…",
      total > 1 && current ? "第 " + current + "/" + total + " 项" : "",
      item.status?.speed && item.status.speed !== "~" ? item.status.speed : "",
      item.status?.eta && item.status.eta !== "~" ? "剩余 " + item.status.eta : "",
      item.status?.total && item.status.total !== "~" ? item.status.total : "",
    ].filter(Boolean).join(" · ");
  }
  metaEl.textContent = metaText || item.url || "";
  metaEl.title = errorInfo?.raw || item.metadata?.filename || "";
  metaEl.classList.toggle("is-error", displayState === "error");
  const progressEl = card.querySelector(".progress");
  const hideProgress = ["error", "canceled", "interrupted", "complete", "ready"].includes(displayState);
  progressEl.classList.toggle("hidden", hideProgress);
  progressEl.classList.toggle("is-indeterminate", displayState === "parsing" || displayState === "merging");
  progressEl.classList.toggle("is-paused", displayState === "paused");
  const bar = progressEl.querySelector("div");
  if (displayState === "parsing" || displayState === "merging") {
    bar.style.width = "35%";
  } else {
    bar.style.width = (displayState === "complete" ? 100 : Math.min(100, Math.max(0, percent))) + "%";
  }
}

function buildDownloadMoreMenu(item, displayState, isHistory, errorDetail) {
  const id = item.metadata?.id || item.hash;
  const urlText = item.metadata?.url || item.url || "";
  const menuItems = [];
  if (displayState === "ready") {
    if (!isHistory) menuItems.push({ label: "立即开始", icon: "play", onClick: () => window.API.resumeDownload(id) });
    menuItems.push({ label: "查看运行日志", icon: "file-text", onClick: () => window.API.openLog(id) });
    menuItems.push({ separator: true });
    menuItems.push({ label: "移除任务", icon: "trash-2", danger: true, onClick: async () => { await window.API.clearDownloadById(id); await refreshDownloads(); } });
  } else if (displayState === "parsing" || displayState === "merging") {
    menuItems.push({ label: "查看运行日志", icon: "file-text", onClick: () => window.API.openLog(id) });
    if (urlText) menuItems.push({ label: "复制视频链接", icon: "copy", onClick: () => window.API.copyText?.(urlText) });
  } else if (displayState === "downloading" || displayState === "paused") {
    menuItems.push({ label: "查看运行日志", icon: "file-text", onClick: () => window.API.openLog(id) });
    if (urlText) menuItems.push({ label: "复制视频链接", icon: "copy", onClick: () => window.API.copyText?.(urlText) });
    if (!isHistory && displayState === "downloading") {
      menuItems.push({ separator: true });
      menuItems.push({ label: "暂停任务", icon: "pause", onClick: () => window.API.pauseDownload(id) });
      menuItems.push({ label: "取消任务", icon: "x", danger: true, onClick: () => window.API.cancelDownload(id) });
    } else if (!isHistory && displayState === "paused") {
      menuItems.push({ separator: true });
      menuItems.push({ label: "继续下载", icon: "play", onClick: () => window.API.resumeDownload(id) });
      menuItems.push({ label: "取消任务", icon: "x", danger: true, onClick: () => window.API.cancelDownload(id) });
    }
  } else if (displayState === "complete") {
    if (item.metadata?.filename) {
      menuItems.push({ label: "播放文件", icon: "play", onClick: () => playCompletedDownload(item) });
      menuItems.push({ label: "在文件夹中显示", icon: "folder-open", onClick: () => window.API.showFile(item.metadata.filename) });
    }
    menuItems.push({
      label: "在媒体库查看",
      icon: "film",
      onClick: () => {
        showView("library");
        const input = document.getElementById("lib-search");
        if (input) input.value = item.metadata?.title || "";
        state.lib.search = input?.value || "";
        state.lib.page = 1;
        loadLibrary();
      },
    });
    if (urlText) menuItems.push({ label: "重新下载", icon: "refresh-cw", onClick: () => requeueHistory({ ...item, url: urlText }) });
    menuItems.push({ label: "查看运行日志", icon: "file-text", onClick: () => window.API.openLog(id) });
    menuItems.push({ separator: true });
    menuItems.push({ label: "移除记录", icon: "trash-2", danger: true, onClick: async () => { await window.API.clearDownloadById(id); await refreshDownloads(); } });
  } else {
    if (displayState === "error") {
      menuItems.push({
        label: "复制错误",
        icon: "copy",
        onClick: async () => {
          const lines = [String(item.metadata?.title || urlText), String(errorDetail || "未记录具体错误")].filter(Boolean);
          try { await window.API.copyText(lines.join("\n")); toast("错误信息已复制"); } catch (error) { toast("复制失败：" + error.message, 4000); }
        },
      });
    }
    menuItems.push({ label: "查看运行日志", icon: "file-text", onClick: () => window.API.openLog(id) });
    if (urlText) menuItems.push({ label: "用其他配置重试", icon: "sliders", onClick: () => openRetryWithConfigModal(item) });
    menuItems.push({ separator: true });
    menuItems.push({ label: "移除记录", icon: "trash-2", danger: true, onClick: async () => { await window.API.clearDownloadById(id); await refreshDownloads(); } });
  }
  return menuItems;
}

function updateDownloadCard(card, item, queuePos = 0) {
  const displayState = resolveDisplayState(item);
  const isHistory = Boolean(item.history || item.restored);
  const displayTitle = item.metadata?.title && item.metadata.title !== "Unknown" ? item.metadata.title : (item.metadata?.url || item.url || "未命名下载");
  card.querySelector("h3").textContent = displayTitle;
  card.querySelector("h3").title = displayTitle;
  const host = extractSiteHost(item.metadata?.url || item.url);
  const thumbBox = card.querySelector(".dl-thumb");
  if (thumbBox) {
    const thumbSrc = item.metadata?.thumbnail && item.metadata.thumbnail !== "NA" ? thumbUrl(item.metadata.thumbnail) : "";
    if (thumbBox.dataset.thumb !== thumbSrc || !thumbBox.childNodes.length) {
      thumbBox.dataset.thumb = thumbSrc;
      thumbBox.replaceChildren();
      if (thumbSrc) {
        const img = el('<img alt="" />');
        img.src = thumbSrc;
        img.onerror = () => {
          thumbBox.replaceChildren(el('<span class="dl-thumb-letter">' + esc((host || displayTitle || "V")[0].toUpperCase()) + "</span>"));
        };
        thumbBox.append(img);
      } else {
        thumbBox.append(el('<span class="dl-thumb-letter">' + esc((host || displayTitle || "V")[0].toUpperCase()) + "</span>"));
      }
    }
  }
  const subEl = card.querySelector(".dl-row-sub");
  if (subEl) {
    const cfgLabel = window.VesperConfigEditor ? window.VesperConfigEditor.displayConfigName(item.configuration || "default-configuration") : (item.configuration || "默认配置");
    const dirPart = item.metadata?.filename ? item.metadata.filename.replace(/[\\/][^\\/]+$/, "") : "";
    subEl.textContent = [host, cfgLabel, dirPart].filter(Boolean).join(" · ") || (item.metadata?.url || item.url || "");
    subEl.title = subEl.textContent;
  }
  const errorDetail = downloadErrorInfo(item).raw;
  updateDownloadProgress(card, item, queuePos);
  const actions = card.querySelector(".actions");
  actions.replaceChildren();
  const id = item.metadata?.id || item.hash;
  const add = (label, fn, cls) => { const b = el("<button" + (cls ? ' class="' + cls + '"' : "") + ">" + label + "</button>"); b.onclick = fn; actions.append(b); };
  const openMore = (x, y) => {
    if (!window.VesperUI?.openContextMenu) return;
    window.VesperUI.openContextMenu(x, y, buildDownloadMoreMenu(item, displayState, isHistory, errorDetail));
  };
  card.oncontextmenu = (event) => {
    if (!window.VesperUI?.openContextMenu) return;
    event.preventDefault();
    openMore(event.clientX, event.clientY);
  };
  if (displayState === "downloading") {
    add("暂停", () => window.API.pauseDownload(id));
    add("取消", () => window.API.cancelDownload(id), "danger");
  } else if (displayState === "paused") {
    add("继续", () => window.API.resumeDownload(id));
    add("取消", () => window.API.cancelDownload(id), "danger");
  } else if (displayState === "complete") {
    if (item.metadata?.filename) add("播放", () => playCompletedDownload(item), "primary");
    add("打开位置", () => item.metadata?.filename && window.API.showFile(item.metadata.filename));
  } else if (displayState === "error" || displayState === "canceled" || displayState === "interrupted") {
    add("重试", () => isHistory ? requeueHistory(item) : window.API.restartDownload(id, false), "primary");
  } else {
    add("取消", () => window.API.cancelDownload(id), "danger");
  }
  const moreBtn = el('<button class="ui-btn-icon" title="更多操作" aria-label="更多操作"></button>');
  if (window.VesperIcons?.iconSvg) moreBtn.innerHTML = window.VesperIcons.iconSvg("more-horizontal", { size: 15 });
  else moreBtn.textContent = "更多";
  moreBtn.onclick = (event) => {
    event.stopPropagation();
    const rect = moreBtn.getBoundingClientRect();
    openMore(rect.left, rect.bottom + 4);
  };
  actions.append(moreBtn);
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

/* 页面入口 */
