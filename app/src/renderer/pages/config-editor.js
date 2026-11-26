"use strict";

(function initConfigEditor(globalScope) {
  let cachedLabels = null;

  async function loadConfigLabels() {
    if (cachedLabels) return cachedLabels;
    if (globalScope.VesperConfigLabels && typeof globalScope.VesperConfigLabels === "object") {
      cachedLabels = globalScope.VesperConfigLabels;
      return cachedLabels;
    }
    try {
      const res = await fetch("../shared/config-labels.zh-CN.json");
      if (res.ok) {
        cachedLabels = await res.json();
        return cachedLabels;
      }
    } catch {}
    cachedLabels = { groups: {}, fields: {} };
    return cachedLabels;
  }

  function displayConfigName(name) {
    if (!name || name === "default-configuration") return "默认配置";
    return String(name);
  }

  function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function deepEqual(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
  }

  function validateConfigDraft(draft, reference) {
    const errors = [];
    if (!draft || typeof draft !== "object" || Array.isArray(draft)) {
      return { ok: false, errors: ["配置结构无效"] };
    }
    if (reference && typeof reference === "object") {
      const refGroups = Object.keys(reference).sort();
      const draftGroups = Object.keys(draft).sort();
      if (JSON.stringify(refGroups) !== JSON.stringify(draftGroups)) {
        errors.push("配置分组集合与默认结构不一致");
        return { ok: false, errors };
      }
      for (const group of refGroups) {
        const refKeys = Object.keys(reference[group] || {}).sort();
        const draftKeys = Object.keys(draft[group] || {}).sort();
        if (JSON.stringify(refKeys) !== JSON.stringify(draftKeys)) {
          errors.push("分组 " + group + " 的字段集合与默认结构不一致");
          continue;
        }
        for (const key of refKeys) {
          const def = reference[group][key];
          const val = draft[group][key]?.value;
          if (def?.renderer === "number" && val !== "" && val !== null && val !== undefined) {
            const num = Number(val);
            if (!Number.isFinite(num)) {
              errors.push(group + "." + key + " 必须是有效数字");
            } else {
              if (typeof def.options?.min === "number" && num < def.options.min) {
                errors.push(group + "." + key + " 不能小于 " + def.options.min);
              }
              if (typeof def.options?.max === "number" && num > def.options.max) {
                errors.push(group + "." + key + " 不能大于 " + def.options.max);
              }
            }
          }
        }
      }
    }
    return { ok: errors.length === 0, errors };
  }

  function summarizeConfig(config, name = "default-configuration") {
    const general = config?.General || {};
    const outputRaw = String(general.output?.value || "").trim() || "系统默认下载目录";
    const audioOnly = Boolean(general["download-type"]?.value);
    let formatLabel = "";
    if (audioOnly) {
      const audioArg = String(general["download-audio-format"]?.value || "mp3");
      formatLabel = "仅音频 · " + audioArg.toUpperCase();
    } else {
      const fmtArg = String(general["download-format"]?.value || "b");
      const opts = Array.isArray(general["download-format"]?.options) ? general["download-format"].options : [];
      const matched = opts.find((opt) => opt && opt.arg === fmtArg);
      const remux = String(general["remux-video"]?.value || "Disabled");
      const prettyMap = {
        b: "最佳兼容单文件",
        "bestvideo*+bestaudio/best": "最高画质（音视频合并）",
        "bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best": "最高画质 MP4",
        "bv*[height<=1080]+ba/b[height<=1080]": "最高 1080p",
        "bv*[height<=720]+ba/b[height<=720]": "最高 720p",
      };
      formatLabel = prettyMap[fmtArg] || matched?.pretty || fmtArg;
      if (remux && remux !== "Disabled") formatLabel += " → " + remux.toUpperCase();
    }
    return {
      name,
      displayName: displayConfigName(name),
      outputDir: outputRaw,
      formatLabel,
      isAudioOnly: audioOnly,
    };
  }

  function safeDescription(text) {
    if (!text) return "";
    return String(text).replace(/stacher/gi, "Vesper");
  }

  function buildControl(groupKey, fieldKey, fieldDef, onValueChange) {
    const doc = globalScope.document;
    const renderer = fieldDef.renderer;
    const value = fieldDef.value;

    if (renderer === "hidden") return null;
    if (renderer === "notice-text") {
      const p = doc.createElement("div");
      p.className = "muted";
      p.textContent = safeDescription(fieldDef.description || "");
      return p;
    }
    if (renderer === "boolean") {
      const input = doc.createElement("input");
      input.type = "checkbox";
      input.role = "switch";
      input.checked = Boolean(value);
      input.onchange = () => onValueChange(input.checked);
      return input;
    }
    if (renderer === "number") {
      const input = doc.createElement("input");
      input.type = "number";
      input.value = value === undefined || value === null ? "" : String(value);
      if (typeof fieldDef.options?.min === "number") input.min = String(fieldDef.options.min);
      if (typeof fieldDef.options?.max === "number") input.max = String(fieldDef.options.max);
      input.onchange = () => onValueChange(input.value === "" ? "" : Number(input.value));
      return input;
    }
    if (renderer === "select") {
      const sel = doc.createElement("select");
      const opts = Array.isArray(fieldDef.options) ? fieldDef.options : [];
      for (const item of opts) {
        const optVal = typeof item === "object" ? item.value : String(item);
        const optLabel = typeof item === "object" ? (item.label || optVal) : (optVal === "Disabled" ? "关闭" : optVal === "None" ? "无" : optVal);
        sel.appendChild(new Option(optLabel, optVal, false, optVal === String(value)));
      }
      if (value && !opts.some((item) => (typeof item === "object" ? item.value : String(item)) === String(value))) {
        sel.appendChild(new Option(String(value), String(value), false, true));
      }
      sel.onchange = () => onValueChange(sel.value);
      return sel;
    }
    if (renderer === "format-selection") {
      const wrap = doc.createElement("div");
      wrap.className = "cfg-format-wrap";
      const sel = doc.createElement("select");
      const opts = Array.isArray(fieldDef.options) ? fieldDef.options : [];
      let matched = false;
      for (const item of opts) {
        const arg = item?.arg ?? String(item);
        const label = item?.pretty ? item.pretty + " (" + arg + ")" : arg;
        const isSel = arg === String(value);
        if (isSel) matched = true;
        sel.appendChild(new Option(label, arg, false, isSel));
      }
      const customOpt = new Option("自定义格式表达式…", "__custom__", false, !matched && Boolean(value));
      sel.appendChild(customOpt);
      const customInput = doc.createElement("input");
      customInput.type = "text";
      customInput.placeholder = "例如 bv*[height<=1080]+ba/b";
      customInput.value = matched ? "" : String(value || "");
      customInput.className = matched ? "hidden" : "";
      sel.onchange = () => {
        if (sel.value === "__custom__") {
          customInput.classList.remove("hidden");
          customInput.focus();
          onValueChange(customInput.value.trim() || "b");
        } else {
          customInput.classList.add("hidden");
          onValueChange(sel.value);
        }
      };
      customInput.onchange = () => onValueChange(customInput.value.trim());
      wrap.append(sel, customInput);
      return wrap;
    }
    if (renderer === "multi-select") {
      const wrap = doc.createElement("div");
      wrap.className = "cfg-multiselect";
      const opts = Array.isArray(fieldDef.options) ? fieldDef.options : [];
      const selected = new Set(String(value || "").split(",").map((s) => s.trim()).filter(Boolean));
      const emit = () => {
        const list = [...selected];
        onValueChange(list.length ? list.join(",") : "none");
      };
      for (const item of opts) {
        const chip = doc.createElement("label");
        chip.className = "cfg-chip-check";
        const cb = doc.createElement("input");
        cb.type = "checkbox";
        cb.checked = selected.has(item);
        cb.onchange = () => {
          if (item === "none" && cb.checked) {
            selected.clear();
            selected.add("none");
            for (const other of wrap.querySelectorAll("input")) other.checked = other === cb;
          } else {
            selected.delete("none");
            if (cb.checked) selected.add(item);
            else selected.delete(item);
            const noneCb = wrap.querySelector('input[data-opt="none"]');
            if (noneCb) noneCb.checked = selected.size === 0;
          }
          emit();
        };
        cb.dataset.opt = item;
        chip.append(cb, doc.createTextNode(item));
        wrap.appendChild(chip);
      }
      return wrap;
    }
    if (renderer === "output-chooser" || renderer === "directory" || renderer === "file" || renderer === "file-open") {
      const wrap = doc.createElement("div");
      wrap.className = "row";
      const input = doc.createElement("input");
      input.type = "text";
      input.className = "grow";
      input.value = String(value || "");
      input.onchange = () => onValueChange(input.value);
      const browse = doc.createElement("button");
      browse.type = "button";
      browse.textContent = renderer === "file" || renderer === "file-open" ? "选择文件" : "浏览目录";
      browse.onclick = async () => {
        let picked = null;
        if (renderer === "output-chooser" || renderer === "directory") {
          picked = await globalScope.API?.saveFolder?.(input.value || undefined);
        } else if (renderer === "file") {
          picked = await globalScope.API?.saveFile?.(input.value || undefined);
        } else {
          picked = await globalScope.API?.openFile?.(input.value || undefined);
        }
        const chosen = Array.isArray(picked?.filePaths) ? picked.filePaths[0] : (picked?.filePath || (typeof picked === "string" ? picked : ""));
        if (chosen) {
          input.value = chosen;
          onValueChange(chosen);
        }
      };
      wrap.append(input, browse);
      return wrap;
    }
    if (renderer === "multi-args-input" || renderer === "script") {
      const wrap = doc.createElement("div");
      wrap.className = "cfg-textarea-wrap";
      if (renderer === "script") {
        const warn = doc.createElement("div");
        warn.className = "cfg-script-warn";
        warn.textContent = "安全提示：脚本会在本机以当前用户权限执行，仅填写您完全信任的命令。";
        wrap.appendChild(warn);
      }
      const ta = doc.createElement("textarea");
      ta.className = "mono";
      ta.rows = 3;
      ta.placeholder = "每行一条参数或命令";
      ta.value = Array.isArray(value) ? value.join("\n") : String(value || "");
      ta.onchange = () => {
        const lines = ta.value.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
        onValueChange(lines);
      };
      wrap.appendChild(ta);
      return wrap;
    }
    if (renderer === "code" || renderer === "custom-args" || renderer === "long-string") {
      const ta = doc.createElement("textarea");
      if (renderer !== "long-string") ta.className = "mono";
      ta.rows = 2;
      ta.value = String(value || "");
      ta.onchange = () => onValueChange(ta.value);
      return ta;
    }
    if (renderer === "password") {
      const wrap = doc.createElement("div");
      wrap.className = "row";
      const input = doc.createElement("input");
      input.type = "password";
      input.className = "grow";
      input.value = String(value || "");
      input.onchange = () => onValueChange(input.value);
      const toggle = doc.createElement("button");
      toggle.type = "button";
      toggle.textContent = "显示";
      toggle.onclick = () => {
        const show = input.type === "password";
        input.type = show ? "text" : "password";
        toggle.textContent = show ? "隐藏" : "显示";
      };
      wrap.append(input, toggle);
      return wrap;
    }
    const input = doc.createElement("input");
    input.type = renderer === "url" ? "url" : "text";
    input.value = value === undefined || value === null ? "" : String(value);
    input.onchange = () => onValueChange(input.value);
    return input;
  }

  async function openConfigEditor(name = "default-configuration", options = {}) {
    const doc = globalScope.document;
    if (!doc) return;
    const [labels, rawConfig, defaultRef] = await Promise.all([
      loadConfigLabels(),
      globalScope.API.loadConfigQuiet(name),
      globalScope.API.loadConfigQuiet("default-configuration"),
    ]);
    if (!rawConfig) {
      globalScope.toast?.("无法读取配置：" + displayConfigName(name), 3500);
      return;
    }
    const draft = deepClone(rawConfig);
    const original = deepClone(rawConfig);
    const groups = Object.keys(draft);
    let activeGroup = options.focusGroup && draft[options.focusGroup] ? options.focusGroup : groups[0];
    let searchQuery = "";
    let dirtyCount = 0;

    const modal = doc.getElementById("lib-modal");
    modal.className = "lib-modal lib-modal-lg";
    modal.replaceChildren();

    const box = doc.createElement("div");
    box.className = "lib-modal-box cfg-editor-box";

    const header = doc.createElement("div");
    header.className = "cfg-editor-head";
    const title = doc.createElement("h3");
    title.textContent = "编辑下载配置 · " + displayConfigName(name);
    const dirtyBadge = doc.createElement("span");
    dirtyBadge.className = "muted";
    const searchInput = doc.createElement("input");
    searchInput.type = "search";
    searchInput.placeholder = "搜索 108 项参数名称或说明…";
    searchInput.setAttribute("aria-label", "搜索配置参数");
    header.append(title, dirtyBadge, searchInput);

    const body = doc.createElement("div");
    body.className = "cfg-editor-body";
    const nav = doc.createElement("aside");
    nav.className = "cfg-editor-nav";
    const panel = doc.createElement("div");
    panel.className = "cfg-editor-panel";
    body.append(nav, panel);

    const errorBanner = doc.createElement("div");
    errorBanner.className = "field-error";

    const footer = doc.createElement("div");
    footer.className = "lib-modal-actions cfg-editor-footer";
    const resetGroupBtn = doc.createElement("button");
    resetGroupBtn.type = "button";
    resetGroupBtn.textContent = "恢复当前分组默认";
    const cancelBtn = doc.createElement("button");
    cancelBtn.type = "button";
    cancelBtn.textContent = "取消";
    const saveBtn = doc.createElement("button");
    saveBtn.type = "button";
    saveBtn.className = "primary";
    saveBtn.textContent = "保存配置";
    footer.append(resetGroupBtn, cancelBtn, saveBtn);

    box.append(header, body, errorBanner, footer);
    modal.appendChild(box);
    modal.classList.remove("hidden");

    function countDirty() {
      let count = 0;
      for (const g of groups) {
        for (const k of Object.keys(draft[g] || {})) {
          if (!deepEqual(draft[g][k]?.value, original[g]?.[k]?.value)) count++;
        }
      }
      dirtyCount = count;
      dirtyBadge.textContent = count > 0 ? ("已修改 " + count + " 项") : "未修改";
    }

    function renderNav() {
      nav.replaceChildren();
      for (const g of groups) {
        const btn = doc.createElement("button");
        btn.type = "button";
        btn.className = "cfg-nav-btn" + (activeGroup === g && !searchQuery ? " active" : "");
        btn.textContent = labels.groups?.[g] || g;
        btn.onclick = () => {
          searchQuery = "";
          searchInput.value = "";
          activeGroup = g;
          renderNav();
          renderFields();
        };
        nav.appendChild(btn);
      }
    }

    function renderFields() {
      panel.replaceChildren();
      const q = searchQuery.trim().toLowerCase();
      const targetGroups = q ? groups : [activeGroup];
      let rendered = 0;
      for (const g of targetGroups) {
        const entries = Object.entries(draft[g] || {}).sort(([, a], [, b]) => (a.index ?? 0) - (b.index ?? 0));
        const groupRows = [];
        for (const [key, fieldDef] of entries) {
          if (fieldDef.renderer === "hidden") continue;
          const label = labels.fields?.[g + "." + key] || key;
          const help = safeDescription(fieldDef.description || "");
          if (q && !(label.toLowerCase().includes(q) || key.toLowerCase().includes(q) || help.toLowerCase().includes(q))) {
            continue;
          }
          const control = buildControl(g, key, fieldDef, (nextVal) => {
            draft[g][key].value = nextVal;
            countDirty();
          });
          if (!control) continue;
          const rowEl = doc.createElement("div");
          rowEl.className = "cfg-field-row" + (fieldDef.renderer === "boolean" ? " is-switch" : "");
          const meta = doc.createElement("div");
          meta.className = "cfg-field-meta";
          const lbl = doc.createElement("div");
          lbl.className = "cfg-field-label";
          lbl.textContent = label;
          meta.appendChild(lbl);
          if (help && fieldDef.renderer !== "notice-text") {
            const desc = doc.createElement("div");
            desc.className = "cfg-field-help muted";
            desc.textContent = help;
            meta.appendChild(desc);
          }
          const ctrlWrap = doc.createElement("div");
          ctrlWrap.className = "cfg-field-ctrl";
          ctrlWrap.appendChild(control);
          rowEl.append(meta, ctrlWrap);
          groupRows.push(rowEl);
          rendered++;
        }
        if (groupRows.length) {
          if (q) {
            const gh = doc.createElement("h4");
            gh.className = "cfg-group-title";
            gh.textContent = labels.groups?.[g] || g;
            panel.appendChild(gh);
          }
          for (const r of groupRows) panel.appendChild(r);
        }
      }
      if (rendered === 0) {
        const empty = doc.createElement("div");
        empty.className = "lib-empty";
        empty.textContent = "没有匹配的参数项。";
        panel.appendChild(empty);
      }
    }

    const close = () => {
      modal.classList.add("hidden");
      modal.className = "lib-modal hidden";
      modal.replaceChildren();
      doc.removeEventListener("keydown", onEsc);
    };
    const onEsc = (event) => { if (event.key === "Escape") close(); };
    doc.addEventListener("keydown", onEsc);
    cancelBtn.onclick = close;

    resetGroupBtn.onclick = () => {
      if (!defaultRef?.[activeGroup]) return;
      draft[activeGroup] = deepClone(defaultRef[activeGroup]);
      countDirty();
      renderFields();
      globalScope.toast?.("已恢复「" + (labels.groups?.[activeGroup] || activeGroup) + "」默认参数");
    };

    saveBtn.onclick = async () => {
      errorBanner.textContent = "";
      const check = validateConfigDraft(draft, defaultRef || original);
      if (!check.ok) {
        errorBanner.textContent = check.errors[0];
        return;
      }
      saveBtn.disabled = true;
      try {
        const res = await globalScope.API.saveConfig(name, draft);
        if (!res || res.ok === false) {
          throw new Error(res?.error?.message || "保存失败");
        }
        if (globalScope.state && name === (doc.getElementById("config")?.value || "default-configuration")) {
          globalScope.state.config = res.data?.configuration || draft;
        }
        if (typeof options.onSaved === "function") options.onSaved(res.data?.configuration || draft, name);
        if (typeof globalScope.updateDownloadConfigSummary === "function") globalScope.updateDownloadConfigSummary();
        globalScope.toast?.("配置「" + displayConfigName(name) + "」已保存" + (dirtyCount ? "（" + dirtyCount + " 项变更）" : ""));
        close();
      } catch (error) {
        errorBanner.textContent = globalScope.cleanError ? globalScope.cleanError(error) : String(error?.message || error);
      } finally {
        saveBtn.disabled = false;
      }
    };

    searchInput.oninput = () => {
      searchQuery = searchInput.value;
      renderNav();
      renderFields();
    };

    countDirty();
    renderNav();
    renderFields();
  }

  const exported = {
    displayConfigName,
    validateConfigDraft,
    summarizeConfig,
    openConfigEditor,
    loadConfigLabels,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = exported;
  else globalScope.VesperConfigEditor = exported;
})(typeof window !== "undefined" ? window : globalThis);
