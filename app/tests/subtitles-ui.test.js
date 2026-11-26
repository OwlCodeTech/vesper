"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { createApi } = require("../src/preload/api");
const { cleanError } = require("../src/renderer/error-codes");
const { mediaKind } = require("../src/renderer/media-kind");

class FakeClassList {
  constructor(initial = []) {
    this.set = new Set(initial.filter(Boolean));
  }
  add(...names) { for (const n of names) this.set.add(n); }
  remove(...names) { for (const n of names) this.set.delete(n); }
  toggle(name, force) {
    const shouldHave = force === undefined ? !this.set.has(name) : Boolean(force);
    if (shouldHave) this.set.add(name);
    else this.set.delete(name);
    return shouldHave;
  }
  contains(name) { return this.set.has(name); }
}

class FakeElement {
  constructor(tagName = "div", attrs = {}) {
    this.tagName = String(tagName).toUpperCase();
    this.id = attrs.id || "";
    this.dataset = { ...(attrs.dataset || {}) };
    this.classList = new FakeClassList((attrs.className || "").split(/\s+/));
    this.style = {};
    this.disabled = Boolean(attrs.disabled);
    this.checked = Boolean(attrs.checked);
    this.value = attrs.value ?? "";
    this.textContent = attrs.textContent ?? "";
    this.children = [];
    this.listeners = new Map();
    this.onclick = null;
    this.onchange = null;
    this.options = attrs.options || [];
  }
  append(...nodes) {
    for (const node of nodes) {
      if (node) this.children.push(node);
    }
    if (this.tagName === "SELECT" && !this.value && this.options.length) {
      this.value = this.options[0].value;
    }
  }
  replaceChildren(...nodes) {
    this.children = [];
    this.append(...nodes);
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  removeAttribute() {}
  pause() {}
  contains(target) {
    if (target === this) return true;
    return this.children.some((c) => c.contains?.(target));
  }
  get fullText() {
    if (!this.children.length) return String(this.textContent || "");
    return String(this.textContent || "") + this.children.map((c) => c.fullText).join("\n");
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
  querySelectorAll(selector) {
    const matches = [];
    const selectors = selector.split(",").map((s) => s.trim());
    const matchOne = (node, sel) => {
      if (sel.startsWith("#")) return node.id === sel.slice(1);
      if (sel.startsWith(".")) return node.classList.contains(sel.slice(1));
      if (sel === "[data-tool]") return Boolean(node.dataset?.tool);
      return node.tagName.toLowerCase() === sel.toLowerCase();
    };
    const visit = (node) => {
      for (const child of node.children) {
        if (selectors.some((sel) => matchOne(child, sel))) matches.push(child);
        visit(child);
      }
    };
    visit(this);
    return matches;
  }
}

function parseSimpleEl(html) {
  const root = new FakeElement("div");
  const selectMatch = html.match(/<select\s+id="([^"]+)"[^>]*>([\s\S]*?)<\/select>/);
  if (selectMatch) {
    const options = [...selectMatch[2].matchAll(/<option\s+value="([^"]+)"[^>]*>([^<]*)<\/option>/g)]
      .map((m) => ({ value: m[1], textContent: m[2], disabled: false }));
    const select = new FakeElement("select", { id: selectMatch[1], value: options[0]?.value || "", options });
    root.append(select);
    return root;
  }
  for (const btn of html.matchAll(/<button[^>]*id="([^"]+)"[^>]*>([^<]*)<\/button>/g)) {
    const fullTag = btn[0];
    const className = (fullTag.match(/class="([^"]+)"/) || [])[1] || "";
    root.append(new FakeElement("button", { id: btn[1], className, textContent: btn[2] }));
  }
  for (const span of html.matchAll(/<span[^>]*id="([^"]+)"[^>]*>([^<]*)<\/span>/g)) {
    const fullTag = span[0];
    const className = (fullTag.match(/class="([^"]+)"/) || [])[1] || "";
    root.append(new FakeElement("span", { id: span[1], className, textContent: span[2] }));
  }
  return root;
}

function buildToolsHarness() {
  const elements = new Map();
  const register = (el) => {
    if (el.id) elements.set(el.id, el);
    return el;
  };
  const tabs = register(new FakeElement("div", { id: "tool-tabs" }));
  for (const name of ["convert", "trim", "audio", "audio-convert", "gif", "compose", "remux", "repair", "subtitles"]) {
    const btn = new FakeElement("button", {
      className: name === "convert" ? "seg active" : "seg",
      dataset: { tool: name },
    });
    tabs.append(btn);
  }
  register(new FakeElement("div", { id: "tool-options" }));
  register(new FakeElement("div", { id: "tool-file", textContent: "未选择文件" }));
  register(new FakeElement("button", { id: "tool-pick" }));
  register(new FakeElement("button", { id: "tool-from-library" }));
  register(new FakeElement("div", { id: "tool-preview-pane" }));
  register(new FakeElement("div", { id: "tool-preview-empty" }));
  register(new FakeElement("video", { id: "tool-preview-video", className: "hidden" }));
  register(new FakeElement("audio", { id: "tool-preview-audio", className: "hidden" }));
  register(new FakeElement("div", { id: "tool-preview-markers", className: "hidden" }));
  register(new FakeElement("span", { id: "tool-playhead-time" }));
  register(new FakeElement("div", { id: "tool-preview-meta" }));
  register(new FakeElement("button", { id: "tool-mark-start" }));
  register(new FakeElement("button", { id: "tool-mark-end" }));
  register(new FakeElement("button", { id: "tool-run" }));
  register(new FakeElement("button", { id: "tool-cancel", disabled: true }));
  register(new FakeElement("div", { id: "tool-progress" }));
  register(new FakeElement("div", { id: "tool-status" }));
  register(new FakeElement("div", { id: "tool-result", className: "hidden" }));
  register(new FakeElement("div", { id: "tool-result-actions", className: "hidden" }));
  for (const id of [
    "tool-result-open",
    "tool-result-folder",
    "tool-result-open-subtitle",
    "tool-result-folder-subtitle",
    "tool-result-use-subtitle",
    "tool-result-open-video",
    "tool-result-folder-video",
    "tool-result-reuse",
  ]) {
    register(new FakeElement("button", { id }));
  }

  const document = {
    getElementById(id) {
      if (elements.has(id)) return elements.get(id);
      const found = elements.get("tool-options")?.querySelector("#" + id) || elements.get("tool-result")?.querySelector("#" + id);
      return found || null;
    },
    querySelectorAll(selector) {
      if (selector === "#tool-tabs [data-tool]") return tabs.children;
      return [];
    },
    createElement(tag) {
      return new FakeElement(tag);
    },
  };

  const toasts = [];
  let progressListener = null;
  const apiCalls = [];
  const api = {
    browseForMediaFiles: async () => ({ canceled: true, filePaths: [] }),
    pickSubtitleFile: async () => ({ canceled: true, filePaths: [] }),
    runFfmpegTool: async (...args) => { apiCalls.push(["runFfmpegTool", ...args]); return {}; },
    cancelFfmpegTool: async (hash) => { apiCalls.push(["cancelFfmpegTool", hash]); return true; },
    openFileWithApp: async (filePath, app) => { apiCalls.push(["openFileWithApp", filePath, app]); },
    showFile: async (filePath) => { apiCalls.push(["showFile", filePath]); },
    getFileDropPath: async (file) => file?.path || "",
    onFfmpegProgress: (cb) => { progressListener = cb; },
  };
  const state = {
    tool: { name: "convert", file: null, item: null, overlay: null, activeHash: null, running: false, output: null },
  };
  const sandbox = {
    window: { VesperPages: {}, API: api },
    document,
    state,
    el: parseSimpleEl,
    toast: (msg) => toasts.push(msg),
    cleanError,
    mediaKind,
    fileUrl: (p) => "file:///" + String(p || "").replace(/\\/g, "/"),
    markLibraryDirty: () => {},
    showView: (view) => { state.currentView = view; },
    Object,
    Number,
    String,
    Boolean,
    Math,
    Date,
  };
  const toolsSrc = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "pages", "tools.js"), "utf8");
  vm.runInNewContext(toolsSrc, sandbox);
  sandbox.window.VesperPages.tools.mount();
  return { sandbox, document, state, api, apiCalls, toasts, emitProgress: (p) => progressListener?.(p), tabs };
}

test("preload API maps pickSubtitleFile to vesper:pickSubtitleFile without parameters", async () => {
  const calls = [];
  const api = createApi({
    invoke(channel, ...args) { calls.push([channel, ...args]); return Promise.resolve({ canceled: false, filePaths: ["F:/sub.srt"] }); },
    on() {},
  });
  const res = await api.pickSubtitleFile();
  assert.deepEqual(calls, [["vesper:pickSubtitleFile"]]);
  assert.deepEqual(res, { canceled: false, filePaths: ["F:/sub.srt"] });
});

test("index.html exposes subtitles tool tab and dual subtitle/video result buttons", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "index.html"), "utf8");
  assert.ok(html.includes('data-tool="subtitles"'));
  assert.ok(html.includes("字幕生成与翻译"));
  for (const id of [
    "tool-result-open",
    "tool-result-folder",
    "tool-result-open-subtitle",
    "tool-result-folder-subtitle",
    "tool-result-use-subtitle",
    "tool-result-open-video",
    "tool-result-folder-video",
    "tool-result-reuse",
  ]) {
    assert.ok(html.includes('id="' + id + '"'), "missing button " + id);
  }
});

test("subtitles tool switches between speech and SRT source, restricts audio to SRT, and renders dual results via textContent", async () => {
  const { sandbox, document, state, api, apiCalls } = buildToolsHarness();
  const subTab = document.querySelectorAll("#tool-tabs [data-tool]").find((b) => b.dataset.tool === "subtitles");
  subTab.onclick();
  assert.equal(state.tool.name, "subtitles");
  assert.equal(document.getElementById("tool-status").textContent, "字幕生成与翻译");

  // Audio files only allow SRT output
  sandbox.setToolFile("F:/media/podcast.mp3");
  const outputSelect = document.getElementById("opt-output");
  assert.equal(outputSelect.value, "srt");
  assert.equal(outputSelect.options.find((o) => o.value === "soft").disabled, true);
  assert.equal(outputSelect.options.find((o) => o.value === "hard").disabled, true);

  // Video file re-enables soft and hard output
  sandbox.useItemInTool({ hash: "lib-hash-1", filename: "F:/media/clip.mp4", duration: 12 });
  assert.equal(outputSelect.options.find((o) => o.value === "soft").disabled, false);
  assert.equal(outputSelect.options.find((o) => o.value === "hard").disabled, false);

  // 1) Speech source (subtitlePath omitted)
  document.getElementById("opt-mode").value = "bilingual";
  document.getElementById("opt-mode").onchange();
  document.getElementById("opt-output").value = "soft";
  document.getElementById("opt-output").onchange();
  document.getElementById("opt-language").value = "ja";
  document.getElementById("opt-language").onchange();

  api.runFfmpegTool = async (tool, item, options) => {
    apiCalls.push(["runFfmpegTool", tool, item, options]);
    return {
      subtitlePath: "F:/media/clip.bilingual.zh-Hans.srt",
      videoPath: "F:/media/clip.bilingual.zh-Hans.subtitled.mkv",
      warning: "字幕文件已生成，媒体库索引写入失败。",
    };
  };
  await document.getElementById("tool-run").onclick();

  assert.equal(apiCalls.length, 1);
  assert.equal(apiCalls[0][1], "subtitles");
  assert.equal(apiCalls[0][2].hash, "lib-hash-1");
  assert.deepEqual({ ...apiCalls[0][3] }, { mode: "bilingual", output: "soft", language: "ja" });
  assert.equal("subtitlePath" in apiCalls[0][3], false);

  // Both subtitle and video results are rendered via textContent and accessible via dedicated buttons
  const resultText = document.getElementById("tool-result").fullText;
  assert.ok(resultText.includes("F:/media/clip.bilingual.zh-Hans.srt"));
  assert.ok(resultText.includes("F:/media/clip.bilingual.zh-Hans.subtitled.mkv"));
  assert.ok(resultText.includes("字幕文件已生成，媒体库索引写入失败。"));
  assert.equal(document.getElementById("tool-result-open-subtitle").classList.contains("hidden"), false);
  assert.equal(document.getElementById("tool-result-open-video").classList.contains("hidden"), false);

  document.getElementById("tool-result-open-subtitle").onclick();
  document.getElementById("tool-result-folder-video").onclick();
  assert.deepEqual(apiCalls[1], ["openFileWithApp", "F:/media/clip.bilingual.zh-Hans.srt", "default"]);
  assert.deepEqual(apiCalls[2], ["showFile", "F:/media/clip.bilingual.zh-Hans.subtitled.mkv"]);

  // 2) Pick existing SRT file, then clear back to speech
  api.pickSubtitleFile = async () => ({ canceled: false, filePaths: ["F:/media/existing.srt"] });
  await document.getElementById("opt-subtitle-pick").onclick();
  assert.equal(document.getElementById("opt-subtitle-path").textContent, "F:/media/existing.srt");
  assert.equal(document.getElementById("opt-subtitle-source").value, "srt");

  await document.getElementById("tool-run").onclick();
  assert.equal(apiCalls[3][3].subtitlePath, "F:/media/existing.srt");

  document.getElementById("opt-subtitle-clear").onclick();
  assert.equal(document.getElementById("opt-subtitle-source").value, "speech");
  assert.equal(state.tool.subtitlePath, null);
});

test("subtitles tool locks source changes, reports progress phases, and handles cancellation while running", async () => {
  const { sandbox, document, state, api, apiCalls, emitProgress } = buildToolsHarness();
  const subTab = document.querySelectorAll("#tool-tabs [data-tool]").find((b) => b.dataset.tool === "subtitles");
  subTab.onclick();
  sandbox.useItemInTool({ hash: "job-hash-99", filename: "F:/media/talk.mp4", duration: 30 });

  let rejectRun;
  api.runFfmpegTool = (tool, item, options) => {
    apiCalls.push(["runFfmpegTool", tool, item, options]);
    return new Promise((_resolve, reject) => { rejectRun = reject; });
  };

  const runPromise = document.getElementById("tool-run").onclick();
  assert.equal(state.tool.running, true);
  assert.equal(document.getElementById("tool-pick").disabled, true);
  assert.equal(document.getElementById("tool-from-library").disabled, true);
  assert.equal(document.getElementById("tool-cancel").disabled, false);

  // Attempting to switch source or tab while running is blocked
  sandbox.useItemInTool({ hash: "other-hash", filename: "F:/media/other.mp4", duration: 5 });
  const convertTab = document.querySelectorAll("#tool-tabs [data-tool]").find((b) => b.dataset.tool === "convert");
  convertTab.onclick();
  assert.equal(state.tool.name, "subtitles");
  assert.equal(state.tool.file, "F:/media/talk.mp4");
  assert.equal(state.tool.activeHash, "job-hash-99");

  // Progress events for another hash are ignored; matching hash updates phase and percent
  emitProgress({ hash: "unrelated-hash", phase: "audio", percent: 50 });
  assert.equal(document.getElementById("tool-progress").style.width, "0%");

  emitProgress({ hash: "job-hash-99", phase: "transcribing", percent: 38 });
  assert.equal(document.getElementById("tool-progress").style.width, "38%");
  assert.equal(document.getElementById("tool-status").textContent, "正在语音转写（38%）");

  emitProgress({ hash: "job-hash-99", phase: "translating", percent: 72 });
  assert.equal(document.getElementById("tool-status").textContent, "正在翻译字幕（72%）");

  // Cancel while running invokes cancelFfmpegTool with the active hash
  document.getElementById("tool-cancel").onclick();
  assert.deepEqual(apiCalls.at(-1), ["cancelFfmpegTool", "job-hash-99"]);
  assert.equal(document.getElementById("tool-status").textContent, "正在取消…");
  assert.equal(document.getElementById("tool-cancel").disabled, true);

  const abortErr = Object.assign(new Error("This operation was aborted"), { name: "AbortError" });
  rejectRun(abortErr);
  await runPromise;

  assert.equal(state.tool.running, false);
  assert.equal(document.getElementById("tool-status").textContent, "已取消处理。");
  assert.equal(document.getElementById("tool-pick").disabled, false);
  assert.equal(document.getElementById("tool-run").disabled, false);
  assert.equal(document.getElementById("tool-cancel").disabled, true);
});
