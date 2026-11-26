"use strict";

// 下载页：链接解析预览、批量解析、任务列表与进度。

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
  const fmtRow = document.getElementById("dl-preview-format-row");
  const fmtSelect = document.getElementById("dl-preview-format");
  const fmtStatus = document.getElementById("dl-preview-format-status");
  if (fmtRow && fmtSelect) {
    const isSingle = !preview.isPlaylist && (preview.entries || []).length <= 1;
    fmtRow.classList.toggle("hidden", !isSingle);
    if (isSingle && fmtSelect.dataset.url !== preview.url) {
      fmtSelect.dataset.url = preview.url || "";
      fmtSelect.value = "";
      while (fmtSelect.options.length > 6) fmtSelect.remove(6);
      if (fmtStatus) fmtStatus.textContent = "";
    }
  }
  const thumb = document.getElementById("dl-preview-thumb");
  thumb.style.backgroundImage = preview.thumbnail ? 'url("' + preview.thumbnail.replace(/"/g, "%22") + '")' : "";
  if (preview.thumbnail) thumb.replaceChildren();
  else thumb.replaceChildren(window.VesperIcons.icon(preview.isPlaylist ? "list-video" : "play", { size: 22 }));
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

function applyFormatOverride(baseArgs, formatOverride) {
  const out = [];
  const list = Array.isArray(baseArgs) ? baseArgs : [];
  if (!formatOverride) return [...list];
  for (let i = 0; i < list.length; i++) {
    const token = String(list[i] ?? "");
    if (token === "--format" || token === "-f") { i++; continue; }
    if (token.startsWith("--format=") || token.startsWith("-f=")) continue;
    out.push(list[i]);
  }
  out.push("--format", formatOverride);
  return out;
}

function extractSiteHost(urlText) {
  try {
    const host = new URL(String(urlText || "")).hostname.replace(/^www\./i, "");
    return host || "";
  } catch {
    return "";
  }
}

function resolveDisplayState(item) {
  const raw = item?.state || "ready";
  if (raw === "failed") return "error";
  if (raw === "downloading") {
    const phase = item?.status?.phase;
    if (phase === "merging") return "merging";
    if (phase === "parsing" && !Number(item?.status?.percent_complete || 0)) return "parsing";
    return "downloading";
  }
  if (raw === "preprocessing") return "parsing";
  return raw;
}

const DISPLAY_STATE_LABELS = {
  ready: "排队中",
  parsing: "解析中",
  downloading: "下载中",
  merging: "合并中",
  paused: "已暂停",
  complete: "已完成",
  error: "失败",
  canceled: "已取消",
  interrupted: "已中断",
};

window.VesperDownloadHelpers = { applyFormatOverride, extractSiteHost, resolveDisplayState, DISPLAY_STATE_LABELS };

async function updateDownloadConfigSummary(matchedRule) {
  const textEl = document.getElementById("dl-config-summary-text");
  const badgeEl = document.getElementById("dl-rule-badge");
  const select = document.getElementById("config");
  if (!textEl || !select) return;
  const name = select.value || "default-configuration";
  try {
    const cfg = await window.API.loadConfigQuiet(name);
    if (name === "default-configuration" && cfg) state.config = cfg;
    const sum = window.VesperConfigEditor?.summarizeConfig?.(cfg, name);
    if (sum) {
      textEl.textContent = "保存至：" + sum.outputDir + " · 格式：" + sum.formatLabel;
      textEl.title = sum.outputDir;
    } else {
      textEl.textContent = "当前配置：" + name;
    }
  } catch {
    textEl.textContent = "当前配置：" + name;
  }
  if (badgeEl) {
    badgeEl.classList.toggle("hidden", !matchedRule);
    if (matchedRule && typeof matchedRule === "object") {
      badgeEl.title = "匹配规则：" + (matchedRule.label || matchedRule.pattern);
    } else {
      badgeEl.title = "";
    }
  }
}
window.updateDownloadConfigSummary = updateDownloadConfigSummary;

async function refreshUrlRules() {
  try {
    const rows = await window.API.getAllURLDetectionPatterns?.();
    state.urlRules = Array.isArray(rows) ? rows : [];
  } catch {
    state.urlRules = [];
  }
}
window.refreshUrlRules = refreshUrlRules;

function applyUrlRuleForText(rawText) {
  const select = document.getElementById("config");
  if (!select || !window.VesperUrlRules?.matchUrlRule) return null;
  const available = [...select.options].map((opt) => opt.value);
  const matched = window.VesperUrlRules.matchUrlRule(rawText, state.urlRules || [], available);
  state.matchedUrlRule = matched;
  if (matched && select.value !== matched.configuration_name) {
    select.value = matched.configuration_name;
  }
  updateDownloadConfigSummary(matched || false);
  return matched;
}
window.applyUrlRuleForText = applyUrlRuleForText;

async function addPreviewToQueue() {
  const preview = state.preview;
  if (!preview) return;
  if (preview.batchResults) { await addBatchToQueue(); return; }
  const configName = document.getElementById("config").value;
  const config = configName === "default-configuration" ? state.config : await window.API.loadConfigQuiet(configName);
  const { args, metadata_args, prescript, postscript } = await window.API.buildArgs(config);
  const fmtOverride = !preview.isPlaylist ? (document.getElementById("dl-preview-format")?.value || "") : "";
  const finalArgs = applyFormatOverride(args, fmtOverride);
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
        await window.API.download(target, finalArgs, metadata_args, configName, false, prescript, postscript);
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
  document.getElementById("dl-preview-thumb").replaceChildren(window.VesperIcons.icon("list-video", { size: 22 }));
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
function bindDownloadInputControls() {
  document.getElementById("download-form").onsubmit = async (event) => {
    event.preventDefault();
    await parsePreview();
  };
  const urlInput = document.getElementById("url");
  if (urlInput) {
    urlInput.addEventListener("input", () => applyUrlRuleForText(urlInput.value));
    urlInput.addEventListener("paste", () => setTimeout(() => applyUrlRuleForText(urlInput.value), 0));
  }
  const dlView = document.getElementById("downloads");
  if (dlView) {
    dlView.addEventListener("dragover", (event) => {
      event.preventDefault();
      dlView.classList.add("is-drop-active");
    });
    dlView.addEventListener("dragleave", (event) => {
      if (!dlView.contains(event.relatedTarget)) dlView.classList.remove("is-drop-active");
    });
    dlView.addEventListener("drop", async (event) => {
      event.preventDefault();
      dlView.classList.remove("is-drop-active");
      const files = [...(event.dataTransfer?.files || [])];
      const txtFile = files.find((file) => /\.txt$/i.test(file.name || ""));
      if (txtFile && typeof txtFile.text === "function") {
        const content = await txtFile.text();
        const batchPanel = document.getElementById("dl-batch");
        const batchText = document.getElementById("dl-batch-text");
        if (batchPanel && batchText) {
          batchPanel.classList.remove("hidden");
          batchText.value = content.trim();
          toast("已导入文本链接列表，点击“开始解析”即可批量解析");
        }
        return;
      }
      const droppedText = event.dataTransfer?.getData("text/uri-list") || event.dataTransfer?.getData("text/plain") || "";
      const cleaned = droppedText.trim();
      if (!cleaned || !urlInput) return;
      if (cleaned.includes("\n")) {
        const batchPanel = document.getElementById("dl-batch");
        const batchText = document.getElementById("dl-batch-text");
        if (batchPanel && batchText) {
          batchPanel.classList.remove("hidden");
          batchText.value = cleaned;
          toast("检测到多条链接，已填入批量添加面板");
          return;
        }
      }
      urlInput.value = cleaned;
      applyUrlRuleForText(cleaned);
      await parsePreview();
    });
  }
  document.addEventListener("paste", (event) => {
    if (window.VesperStore?.app?.get?.().view && window.VesperStore.app.get().view !== "downloads") return;
    const activeEl = document.activeElement;
    if (activeEl && (activeEl.tagName === "INPUT" || activeEl.tagName === "TEXTAREA" || activeEl.isContentEditable)) return;
    if (!document.getElementById("downloads")?.classList.contains("active")) return;
    const pasted = event.clipboardData?.getData("text/plain")?.trim();
    if (!pasted || !/^https?:\/\//i.test(pasted) || !urlInput) return;
    event.preventDefault();
    urlInput.value = pasted;
    applyUrlRuleForText(pasted);
    parsePreview();
  });
  document.addEventListener("keydown", async (event) => {
    if (event.key !== "Delete") return;
    if (!document.getElementById("downloads")?.classList.contains("active")) return;
    const activeEl = document.activeElement;
    if (activeEl && (activeEl.tagName === "INPUT" || activeEl.tagName === "TEXTAREA" || activeEl.isContentEditable)) return;
    const selectedId = state.selectedDownloadId;
    if (!selectedId || !state.downloads[selectedId]) return;
    const st = downloadState(state.downloads[selectedId]);
    if (["complete", "error", "canceled", "interrupted"].includes(st) || state.downloads[selectedId].history) {
      await window.API.clearDownloadById(selectedId);
      state.selectedDownloadId = null;
      await refreshDownloads();
    }
  });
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
  const configSelect = document.getElementById("config");
  if (configSelect) configSelect.onchange = () => { state.matchedUrlRule = null; updateDownloadConfigSummary(false); };
  const changeBtn = document.getElementById("dl-config-change");
  if (changeBtn) {
    changeBtn.onclick = () => {
      const name = document.getElementById("config")?.value || "default-configuration";
      window.VesperConfigEditor?.openConfigEditor?.(name, { focusGroup: "General" });
    };
  }
  const loadFormatsBtn = document.getElementById("dl-preview-load-formats");
  if (loadFormatsBtn) {
    loadFormatsBtn.onclick = async () => {
      const url = state.preview?.url;
      const fmtSelect = document.getElementById("dl-preview-format");
      const fmtStatus = document.getElementById("dl-preview-format-status");
      if (!url || !fmtSelect) return;
      loadFormatsBtn.disabled = true;
      if (fmtStatus) fmtStatus.textContent = "读取站点格式中…";
      try {
        const lines = await window.API.fetchFormats(url, await currentMetadataArgs());
        const parsed = (Array.isArray(lines) ? lines : String(lines || "").split(/\r?\n/))
          .map((line) => line.trim())
          .filter((line) => /^[0-9a-zA-Z_-]+\s+(mp4|webm|m4a|mp3|mkv|flv|3gp|opus|ogg)\b/i.test(line));
        while (fmtSelect.options.length > 6) fmtSelect.remove(6);
        for (const line of parsed.slice(0, 30)) {
          const id = line.split(/\s+/)[0];
          fmtSelect.appendChild(new Option(line.slice(0, 68), id));
        }
        if (fmtStatus) fmtStatus.textContent = parsed.length ? ("已加载 " + parsed.length + " 个站点格式") : "未解析到独立格式列表，可使用预设";
      } catch (error) {
        if (fmtStatus) fmtStatus.textContent = "读取失败：" + cleanError(error);
      } finally {
        loadFormatsBtn.disabled = false;
      }
    };
  }
}

window.VesperPages.downloads = {
  mount() {
    renderDownloads();
    bindDownloadControls();
    bindDownloadInputControls();
    refreshUrlRules().catch(() => {});
    updateDownloadConfigSummary(false);
    window.API.onClipboardText?.((url) => {
      const input = document.getElementById("url");
      if (!url || !input) return;
      input.value = url;
      applyUrlRuleForText(url);
      toast("已从剪贴板捕获链接：" + String(url).slice(0, 60), 3200);
    });
    window.API.onDownloadStatus((item) => {
      state.downloads[item.metadata.id] = item;
      renderDownloads();
      if (item.state === "complete") markLibraryDirty();
    });
    // 进度推送按帧合并（core/events.js），每帧每个任务只更新一次。
    const progressBatcher = window.VesperEvents.createBatcher((batch) => {
      const list = document.getElementById("download-list");
      for (const [key, update] of batch) {
        const item = state.downloads[key];
        // 已经结束的任务不再接受进度，避免旧进度覆盖最终状态。
        if (!item || ["complete", "error", "canceled", "paused"].includes(item.state)) continue;
        item.state = update.state;
        item.status = { ...item.status, ...update.status };
        const card = list.querySelector('[data-id="' + CSS.escape(String(key)) + '"]');
        if (card) updateDownloadProgress(card, item);
      }
    });
    window.API.onDownloadProgress((progress) => progressBatcher.push(progress?.metadata?.id, progress));
    window.API.onDownloadError((error) => { const info = window.VesperErrors.describeError(error); toast(info.message + "：" + info.hint, 5000); });
  },
  onShow() {},
};
