"use strict";

// 媒体处理页：工具选择、参数、运行与结果。

/* ---------- 媒体处理 ---------- */
const TOOL_NAMES = { convert: "格式转换", trim: "片段裁剪", audio: "提取音频", "audio-convert": "音频转换", gif: "生成 GIF", compose: "多轨合成（画中画）", remux: "重新封装（Remux）", repair: "文件修复", subtitles: "字幕生成与翻译" };
const SUBTITLE_PHASES = {
  audio: "正在提取音轨",
  transcribing: "正在语音转写",
  translating: "正在翻译字幕",
  exporting: "正在导出字幕与视频",
  indexing: "正在同步媒体库索引",
};

function setToolSubtitlePath(subtitlePath) {
  state.tool.subtitlePath = subtitlePath || null;
  state.tool.subtitleSource = state.tool.subtitlePath ? "srt" : "speech";
  syncSubtitleOptionsUI();
}

function syncSubtitleOptionsUI() {
  const sourceSelect = document.getElementById("opt-subtitle-source");
  const pathEl = document.getElementById("opt-subtitle-path");
  const clearBtn = document.getElementById("opt-subtitle-clear");
  const outputSelect = document.getElementById("opt-output");
  const hasSrt = Boolean(state.tool.subtitlePath);
  const sourceMode = state.tool.subtitleSource || (hasSrt ? "srt" : "speech");
  if (sourceSelect) sourceSelect.value = sourceMode;
  if (pathEl) {
    pathEl.textContent = hasSrt
      ? state.tool.subtitlePath
      : (sourceMode === "srt" ? "未选择 SRT 字幕文件" : "未选择（使用音轨语音转写）");
  }
  if (clearBtn) {
    clearBtn.classList.toggle("hidden", !hasSrt && sourceMode !== "srt");
    clearBtn.disabled = Boolean(state.tool.running);
  }
  if (outputSelect) {
    const isAudio = Boolean(state.tool.file && mediaKind(state.tool.file) === "audio");
    for (const opt of outputSelect.options) {
      if (opt.value !== "srt") opt.disabled = isAudio;
    }
    if (isAudio && outputSelect.value !== "srt") {
      outputSelect.value = "srt";
      state.tool.subtitleOutputMode = "srt";
    }
  }
}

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
  } else if (tool === "subtitles") {
    add('<label>字幕来源<select id="opt-subtitle-source"><option value="speech">音轨语音转写（Whisper）</option><option value="srt">已有 UTF-8 SRT 字幕</option></select></label>');
    add('<div><label>已有 SRT 字幕文件（可选，不选则从音轨转写）</label><div class="row"><button type="button" id="opt-subtitle-pick">选择 SRT 字幕</button><button type="button" id="opt-subtitle-clear" class="hidden">改用音轨转写</button><span id="opt-subtitle-path" class="muted">未选择（使用音轨语音转写）</span></div></div>');
    add('<label>字幕内容<select id="opt-mode"><option value="original">原文 / 原声转写</option><option value="translated">简体中文译文</option><option value="bilingual">简中与原文双语</option></select></label>');
    add('<label>输出方式<select id="opt-output"><option value="srt">外挂 UTF-8 SRT (.srt)</option><option value="soft">外挂 SRT + MKV 软字幕 (.mkv)</option><option value="hard">外挂 SRT + MP4 硬字幕 (.mp4)</option></select></label>');
    add('<label>源语言<select id="opt-language"><option value="auto">自动识别 (auto)</option><option value="zh">中文 (zh)</option><option value="en">英语 (en)</option><option value="ja">日语 (ja)</option><option value="ko">韩语 (ko)</option><option value="yue">粤语 (yue)</option><option value="es">西班牙语 (es)</option><option value="fr">法语 (fr)</option><option value="de">德语 (de)</option><option value="ru">俄语 (ru)</option><option value="pt">葡萄牙语 (pt)</option><option value="it">意大利语 (it)</option><option value="ar">阿拉伯语 (ar)</option><option value="hi">印地语 (hi)</option></select></label>');
    add('<p class="muted">默认识别源语言，翻译目标为简体中文。输出写到源媒体同目录，原媒体和已有字幕保持原样。</p>');
    const sourceSelect = box.querySelector("#opt-subtitle-source");
    const pickBtn = box.querySelector("#opt-subtitle-pick");
    const clearBtn = box.querySelector("#opt-subtitle-clear");
    const modeSelect = box.querySelector("#opt-mode");
    const outputSelect = box.querySelector("#opt-output");
    const langSelect = box.querySelector("#opt-language");
    if (state.tool.subtitleMode) modeSelect.value = state.tool.subtitleMode;
    if (state.tool.subtitleOutputMode) outputSelect.value = state.tool.subtitleOutputMode;
    if (state.tool.subtitleLanguage) langSelect.value = state.tool.subtitleLanguage;
    modeSelect.onchange = () => { state.tool.subtitleMode = modeSelect.value; };
    outputSelect.onchange = () => { state.tool.subtitleOutputMode = outputSelect.value; };
    langSelect.onchange = () => { state.tool.subtitleLanguage = langSelect.value; };
    sourceSelect.onchange = () => {
      state.tool.subtitleSource = sourceSelect.value;
      if (sourceSelect.value === "speech") state.tool.subtitlePath = null;
      syncSubtitleOptionsUI();
    };
    pickBtn.onclick = async () => {
      if (state.tool.running) return;
      const picked = await window.API.pickSubtitleFile();
      if (!picked || picked.canceled || !picked.filePaths?.length) return;
      setToolSubtitlePath(picked.filePaths[0]);
    };
    clearBtn.onclick = () => {
      if (state.tool.running) return;
      setToolSubtitlePath(null);
    };
    syncSubtitleOptionsUI();
  } else if (tool === "gif") {
    add('<div class="inline"><label>帧率<input id="opt-fps" type="number" value="12" min="1" max="30" /></label><label>宽度<input id="opt-width" type="number" value="480" min="80" /></label></div>');
  } else if (tool === "trim" || tool === "gif") {
    // GIF 也支持裁剪时间
  }
  if (tool === "trim") {
    add('<div class="inline"><label>开始（秒）<div class="tool-time-row"><input id="opt-start" type="number" value="0" min="0" step="0.1" /><button type="button" id="opt-start-now" class="ui-btn-sm">取当前</button></div></label><label>结束（秒）<div class="tool-time-row"><input id="opt-end" type="number" min="0" step="0.1" /><button type="button" id="opt-end-now" class="ui-btn-sm">取当前</button></div></label></div>');
    add('<label class="inline"><input id="opt-accurate" type="checkbox" checked /> 精确裁剪（较慢）</label>');
    add('<label>输出格式<select id="opt-format"><option value="mp4">MP4</option><option value="mkv">MKV</option><option value="mp3">MP3（仅音频）</option></select></label>');
  }
  if (tool === "gif") {
    add('<div class="inline"><label>开始（秒，可选）<div class="tool-time-row"><input id="opt-start" type="number" value="0" min="0" step="0.1" /><button type="button" id="opt-start-now" class="ui-btn-sm">取当前</button></div></label><label>结束（秒，可选）<div class="tool-time-row"><input id="opt-end" type="number" min="0" step="0.1" /><button type="button" id="opt-end-now" class="ui-btn-sm">取当前</button></div></label></div>');
  }
  const hint = el('<p class="muted">输出默认生成新文件，不会覆盖原文件。</p>');
  box.append(hint);
  const startNow = document.getElementById("opt-start-now");
  const endNow = document.getElementById("opt-end-now");
  if (startNow) startNow.onclick = () => capturePlayheadTo("opt-start");
  if (endNow) endNow.onclick = () => capturePlayheadTo("opt-end");
  updateToolMarkerVisibility();
}

function activeToolPreviewMedia() {
  const video = document.getElementById("tool-preview-video");
  const audio = document.getElementById("tool-preview-audio");
  if (video && !video.classList.contains("hidden")) return video;
  if (audio && !audio.classList.contains("hidden")) return audio;
  return null;
}

function formatPlayhead(sec) {
  const val = Math.max(0, Number(sec) || 0);
  const mins = Math.floor(val / 60);
  const rem = (val - mins * 60).toFixed(1).padStart(4, "0");
  return String(mins).padStart(2, "0") + ":" + rem;
}

function capturePlayheadTo(inputId) {
  const media = activeToolPreviewMedia();
  const input = document.getElementById(inputId);
  if (!input) return;
  if (!media) { toast("请先选择可预览的音视频文件"); return; }
  const time = Number((media.currentTime || 0).toFixed(1));
  input.value = String(time);
  toast((inputId === "opt-start" ? "已设置入点：" : "已设置出点：") + formatPlayhead(time));
}

function updateToolMarkerVisibility() {
  const bar = document.getElementById("tool-preview-markers");
  if (!bar) return;
  const hasTimeInputs = Boolean(document.getElementById("opt-start") || document.getElementById("opt-end"));
  const hasMedia = Boolean(activeToolPreviewMedia());
  bar.classList.toggle("hidden", !(hasTimeInputs && hasMedia));
}

function updateToolPreview(filePath) {
  const video = document.getElementById("tool-preview-video");
  const audio = document.getElementById("tool-preview-audio");
  const empty = document.getElementById("tool-preview-empty");
  const meta = document.getElementById("tool-preview-meta");
  if (!video || !audio || !empty) return;
  video.pause?.();
  audio.pause?.();
  video.removeAttribute("src");
  audio.removeAttribute("src");
  video.classList.add("hidden");
  audio.classList.add("hidden");
  if (meta) meta.textContent = "";
  if (!filePath) {
    empty.classList.remove("hidden");
    updateToolMarkerVisibility();
    return;
  }
  const kind = mediaKind(filePath);
  const src = fileUrl(filePath);
  if (kind === "audio") {
    empty.classList.add("hidden");
    audio.src = src;
    audio.classList.remove("hidden");
  } else if (kind === "image") {
    empty.textContent = "图片文件不支持时间轴预览，可直接配置参数处理。";
    empty.classList.remove("hidden");
  } else {
    empty.classList.add("hidden");
    video.src = src;
    video.classList.remove("hidden");
  }
  updateToolMarkerVisibility();
}

function setToolOptionsDisabled(disabled) {
  const isDisabled = Boolean(disabled);
  const box = document.getElementById("tool-options");
  if (box) {
    for (const ctrl of box.querySelectorAll("input, select, button, textarea")) {
      ctrl.disabled = isDisabled;
    }
  }
  for (const id of ["tool-pick", "tool-from-library", "tool-mark-start", "tool-mark-end"]) {
    const btn = document.getElementById(id);
    if (btn) btn.disabled = isDisabled;
  }
  for (const tab of document.querySelectorAll("#tool-tabs [data-tool]")) {
    tab.disabled = isDisabled;
  }
  if (!isDisabled && state.tool.name === "subtitles") {
    syncSubtitleOptionsUI();
  }
}

function setToolFile(filePath) {
  if (state.tool.item && state.tool.item.filename !== filePath) {
    state.tool.item = null;
  }
  state.tool.file = filePath;
  const target = document.getElementById("tool-file");
  target.textContent = filePath || "未选择文件";
  updateToolPreview(filePath);
  if (state.tool.name === "subtitles") syncSubtitleOptionsUI();
}

function useItemInTool(item) {
  if (!item || !item.filename) return;
  if (state.tool.running) {
    showView("tools");
    toast("当前有处理任务正在运行，请等待或取消");
    return;
  }
  state.tool.item = item;
  setToolFile(item.filename);
  showView("tools");
}

async function pickToolFile() {
  if (state.tool.running) return;
  const picked = await window.API.browseForMediaFiles();
  if (!picked || picked.canceled || !picked.filePaths?.length) return;
  state.tool.item = null;
  setToolFile(picked.filePaths[0]);
}

function toolItem() {
  if (state.tool.item) return state.tool.item;
  return { hash: "local-" + Date.now(), filename: state.tool.file, duration: 0 };
}

function updateToolResultActions({ subtitlePath = null, videoPath = null } = {}) {
  const setHidden = (id, hidden) => {
    const node = document.getElementById(id);
    if (node) node.classList.toggle("hidden", Boolean(hidden));
  };
  setHidden("tool-result-open-subtitle", !subtitlePath);
  setHidden("tool-result-folder-subtitle", !subtitlePath);
  setHidden("tool-result-use-subtitle", !subtitlePath);
  setHidden("tool-result-open-video", !videoPath);
  setHidden("tool-result-folder-video", !videoPath);
}

function renderSubtitleResult(resultBox, { subtitlePath, videoPath, warning }) {
  resultBox.replaceChildren();
  if (subtitlePath) {
    const line = document.createElement("div");
    line.id = "tool-result-subtitle";
    line.textContent = "字幕文件：" + subtitlePath;
    resultBox.append(line);
  }
  if (videoPath) {
    const line = document.createElement("div");
    line.id = "tool-result-video";
    line.textContent = "视频文件：" + videoPath;
    resultBox.append(line);
  }
  if (warning) {
    const line = document.createElement("div");
    line.id = "tool-result-warning";
    line.className = "muted";
    line.textContent = "提示：" + warning;
    resultBox.append(line);
  }
}

async function runTool() {
  if (state.tool.running) return;
  if (!state.tool.file) { toast("请先选择文件"); return; }
  const tool = state.tool.name;
  if (tool === "compose" && !state.tool.overlay) { toast("请先选择叠加轨文件"); return; }
  if (tool === "subtitles") {
    const sourceMode = document.getElementById("opt-subtitle-source")?.value || (state.tool.subtitlePath ? "srt" : "speech");
    if (sourceMode === "srt" && !state.tool.subtitlePath) { toast("请先选择 SRT 字幕文件"); return; }
    const kind = mediaKind(state.tool.file);
    if (kind === "image") { toast("图片文件不支持字幕生成与翻译"); return; }
    const outputMode = document.getElementById("opt-output")?.value || "srt";
    if (kind === "audio" && outputMode !== "srt") { toast("音频文件仅支持导出外挂 SRT 字幕"); return; }
  }
  const item = toolItem();
  if (!item.duration && state.tool.item) item.duration = state.tool.item.duration;
  const status = document.getElementById("tool-status");
  const bar = document.getElementById("tool-progress");
  const result = document.getElementById("tool-result");
  const resultActions = document.getElementById("tool-result-actions");
  result.classList.add("hidden");
  resultActions.classList.add("hidden");
  updateToolResultActions();
  state.tool.output = null;
  state.tool.subtitleOutput = null;
  state.tool.videoOutput = null;
  state.tool.running = true;
  state.tool.canceling = false;
  document.getElementById("tool-run").disabled = true;
  setToolOptionsDisabled(true);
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
      markLibraryDirty();
    } else if (tool === "remux") {
      const format = document.getElementById("opt-format").value;
      const output = await window.API.runFfmpegTool("remux", { ...item, filename: item.filename }, { outputFormat: format });
      result.textContent = "重新封装完成：" + output;
      state.tool.output = output;
      result.classList.remove("hidden");
      resultActions.classList.remove("hidden");
      markLibraryDirty();
    } else if (tool === "subtitles") {
      const sourceSelect = document.getElementById("opt-subtitle-source");
      const sourceMode = sourceSelect?.value || (state.tool.subtitlePath ? "srt" : "speech");
      const subtitlePath = sourceMode === "speech" && sourceSelect ? undefined : (state.tool.subtitlePath || undefined);
      const mode = document.getElementById("opt-mode")?.value || state.tool.subtitleMode || "original";
      const outputMode = document.getElementById("opt-output")?.value || state.tool.subtitleOutputMode || "srt";
      const language = document.getElementById("opt-language")?.value || state.tool.subtitleLanguage || "auto";
      const options = {
        ...(subtitlePath ? { subtitlePath } : {}),
        mode,
        output: outputMode,
        language,
      };
      const subtitleResult = await window.API.runFfmpegTool("subtitles", { ...item, filename: item.filename }, options);
      const outSubtitle = subtitleResult?.subtitlePath || (typeof subtitleResult === "string" ? subtitleResult : null);
      const outVideo = subtitleResult?.videoPath || null;
      const warning = subtitleResult?.warning || "";
      const output = outVideo || outSubtitle;
      state.tool.subtitleOutput = outSubtitle;
      state.tool.videoOutput = outVideo;
      state.tool.output = output;
      renderSubtitleResult(result, { subtitlePath: outSubtitle, videoPath: outVideo, warning });
      updateToolResultActions({ subtitlePath: outSubtitle, videoPath: outVideo });
      result.classList.remove("hidden");
      resultActions.classList.remove("hidden");
      markLibraryDirty();
      if (warning) {
        status.textContent = "处理完成：" + warning;
        toast(warning, 4000);
        return;
      }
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
      markLibraryDirty();
    }
    status.textContent = "处理完成。";
  } catch (error) {
    const message = cleanError(error);
    if (error?.name === "AbortError" || /cancel(?:led|ed)|aborted|已取消/i.test(message)) {
      status.textContent = "已取消处理。";
    } else {
      status.textContent = "处理失败：" + message;
      toast("处理失败：" + message, 4000);
    }
  } finally {
    state.tool.running = false;
    state.tool.canceling = false;
    state.tool.activeHash = null;
    document.getElementById("tool-run").disabled = false;
    document.getElementById("tool-cancel").disabled = true;
    setToolOptionsDisabled(false);
  }
}

function bindToolControls() {
  document.querySelectorAll("#tool-tabs [data-tool]").forEach((button) => button.onclick = () => {
    if (state.tool.running) return;
    state.tool.name = button.dataset.tool;
    document.querySelectorAll("#tool-tabs [data-tool]").forEach((b) => b.classList.toggle("active", b === button));
    renderToolOptions();
    document.getElementById("tool-status").textContent = TOOL_NAMES[state.tool.name];
  });
  document.getElementById("tool-pick").onclick = pickToolFile;
  document.getElementById("tool-from-library").onclick = () => {
    if (state.tool.running) return;
    showView("library");
    toast("在媒体库中打开一条媒体，点“媒体处理”");
  };
  const video = document.getElementById("tool-preview-video");
  const audio = document.getElementById("tool-preview-audio");
  const playheadEl = document.getElementById("tool-playhead-time");
  const metaEl = document.getElementById("tool-preview-meta");
  for (const media of [video, audio].filter(Boolean)) {
    media.addEventListener("timeupdate", () => {
      if (playheadEl) playheadEl.textContent = "当前播放头：" + formatPlayhead(media.currentTime);
    });
    media.addEventListener("loadedmetadata", () => {
      const parts = [];
      if (media.videoWidth && media.videoHeight) parts.push(media.videoWidth + "×" + media.videoHeight);
      if (Number.isFinite(media.duration) && media.duration > 0) parts.push("时长 " + formatPlayhead(media.duration));
      if (metaEl) metaEl.textContent = parts.join(" · ");
      updateToolMarkerVisibility();
    });
  }
  const markStart = document.getElementById("tool-mark-start");
  const markEnd = document.getElementById("tool-mark-end");
  if (markStart) markStart.onclick = () => capturePlayheadTo("opt-start");
  if (markEnd) markEnd.onclick = () => capturePlayheadTo("opt-end");
  const previewPane = document.getElementById("tool-preview-pane");
  if (previewPane) {
    previewPane.addEventListener("dragover", (event) => { event.preventDefault(); previewPane.classList.add("is-drop-active"); });
    previewPane.addEventListener("dragleave", (event) => { if (!previewPane.contains(event.relatedTarget)) previewPane.classList.remove("is-drop-active"); });
    previewPane.addEventListener("drop", async (event) => {
      event.preventDefault();
      previewPane.classList.remove("is-drop-active");
      if (state.tool.running) return;
      const file = event.dataTransfer?.files?.[0];
      if (!file) return;
      const filePath = await window.API.getFileDropPath(file).catch(() => "");
      if (filePath) { state.tool.item = null; setToolFile(filePath); }
    });
  }
  document.getElementById("tool-run").onclick = runTool;
  const openOutputPath = (targetPath) => {
    if (targetPath) window.API.openFileWithApp(targetPath, "default").catch((error) => toast("打开失败：" + error.message, 4000));
  };
  const showOutputPath = (targetPath) => {
    if (targetPath) window.API.showFile(targetPath).catch((error) => toast("打开文件夹失败：" + error.message, 4000));
  };
  document.getElementById("tool-result-open").onclick = () => openOutputPath(state.tool.output);
  document.getElementById("tool-result-folder").onclick = () => showOutputPath(state.tool.output);
  const openSubBtn = document.getElementById("tool-result-open-subtitle");
  const folderSubBtn = document.getElementById("tool-result-folder-subtitle");
  const useSubBtn = document.getElementById("tool-result-use-subtitle");
  const openVidBtn = document.getElementById("tool-result-open-video");
  const folderVidBtn = document.getElementById("tool-result-folder-video");
  if (openSubBtn) openSubBtn.onclick = () => openOutputPath(state.tool.subtitleOutput);
  if (folderSubBtn) folderSubBtn.onclick = () => showOutputPath(state.tool.subtitleOutput);
  if (useSubBtn) {
    useSubBtn.onclick = () => {
      if (state.tool.running || !state.tool.subtitleOutput) return;
      if (state.tool.name !== "subtitles") {
        state.tool.name = "subtitles";
        document.querySelectorAll("#tool-tabs [data-tool]").forEach((b) => b.classList.toggle("active", b.dataset.tool === "subtitles"));
        renderToolOptions();
      }
      setToolSubtitlePath(state.tool.subtitleOutput);
      document.getElementById("tool-status").textContent = "已将生成的字幕设为输入字幕";
      toast("已将生成的字幕设为输入字幕", 3000);
    };
  }
  if (openVidBtn) openVidBtn.onclick = () => openOutputPath(state.tool.videoOutput);
  if (folderVidBtn) folderVidBtn.onclick = () => showOutputPath(state.tool.videoOutput);
  document.getElementById("tool-result-reuse").onclick = () => {
    if (state.tool.running || !state.tool.output) return;
    if (/\.srt$/i.test(state.tool.output)) {
      setToolSubtitlePath(state.tool.output);
      document.getElementById("tool-status").textContent = "已将生成的字幕设为输入字幕";
      toast("已将生成的字幕设为输入字幕", 3000);
      return;
    }
    state.tool.item = null;
    setToolFile(state.tool.output);
    document.getElementById("tool-status").textContent = "已将输出文件设为新的输入";
    toast("已将输出文件设为新的输入", 3000);
  };
  document.getElementById("tool-cancel").onclick = () => {
    const hash = state.tool.activeHash || state.tool.item?.hash;
    if (!state.tool.running || !hash) { toast("当前没有可取消的处理任务"); return; }
    state.tool.canceling = true;
    document.getElementById("tool-cancel").disabled = true;
    window.API.cancelFfmpegTool(hash);
    document.getElementById("tool-status").textContent = "正在取消…";
  };
  window.API.onFfmpegProgress((progress) => {
    if (!state.tool.running) return;
    const progressHash = progress?.hash || progress?.itemHash;
    if (progressHash && state.tool.activeHash && progressHash !== state.tool.activeHash) return;
    const percent = Math.max(0, Math.min(100, Math.round(Number(progress?.percent) || 0)));
    document.getElementById("tool-progress").style.width = percent + "%";
    if (progress?.phase === "indexing") {
      document.getElementById("tool-cancel").disabled = true;
    }
    if (state.tool.canceling) return;
    if (progress?.statusText) {
      document.getElementById("tool-status").textContent = progress.statusText;
    } else if (progress?.phase) {
      const phaseLabel = SUBTITLE_PHASES[progress.phase] || progress.phase;
      document.getElementById("tool-status").textContent = phaseLabel + "（" + percent + "%）";
    }
  });
}

/* 页面入口 */
window.VesperPages.tools = {
  mount() {
    renderToolOptions();
    document.getElementById("tool-cancel").disabled = true;
    bindToolControls();
  },
  onShow() {},
};
