"use strict";

function readStoredSetting(key, fallback) {
  try {
    const fromApi = window.API.getItem?.(key);
    if (fromApi !== undefined && fromApi !== null && fromApi !== "") return fromApi;
  } catch {}
  try {
    const fromLocal = localStorage.getItem(key);
    if (fromLocal !== null && fromLocal !== "") return fromLocal;
  } catch {}
  return fallback;
}

async function writeStoredSetting(key, value) {
  const serialized = String(value);
  try { localStorage.setItem(key, serialized); } catch {}
  try { await window.API.setItem?.(key, serialized); } catch {}
}

function parseBoolSetting(raw, fallback) {
  if (raw === null || raw === undefined || raw === "") return fallback;
  const text = String(raw).trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(text)) return true;
  if (["0", "false", "no", "off"].includes(text)) return false;
  return fallback;
}

async function loadSystemPreferences() {
  const maxInput = document.getElementById("set-max-concurrent");
  const notifCheck = document.getElementById("set-notifications");
  const clipCheck = document.getElementById("set-clipboard-watch");
  const trayCheck = document.getElementById("set-close-to-tray");
  const sleepCheck = document.getElementById("set-prevent-sleep");
  if (maxInput) {
    const parsed = Number(readStoredSetting("vesper-max-concurrent", "3"));
    maxInput.value = String(Number.isFinite(parsed) ? Math.max(1, Math.min(10, Math.round(parsed))) : 3);
  }
  if (notifCheck) notifCheck.checked = parseBoolSetting(readStoredSetting("vesper-notifications", "0"), false);
  if (clipCheck) {
    let running = parseBoolSetting(readStoredSetting("vesper-clipboard-watcher", "0"), false);
    try {
      const live = await window.API.isClipboardListenerRunning?.();
      if (typeof live === "boolean") running = live;
    } catch {}
    clipCheck.checked = running;
  }
  if (trayCheck) trayCheck.checked = parseBoolSetting(readStoredSetting("vesper-close-to-tray", "0"), false);
  if (sleepCheck) sleepCheck.checked = parseBoolSetting(readStoredSetting("vesper-prevent-sleep", "1"), true);
}

function bindSystemPreferences() {
  const statusEl = document.getElementById("set-system-status");
  const setStatus = (msg) => { if (statusEl) statusEl.textContent = msg; };
  const maxInput = document.getElementById("set-max-concurrent");
  if (maxInput) {
    maxInput.onchange = async () => {
      const raw = Number(maxInput.value);
      const clamped = Number.isFinite(raw) ? Math.max(1, Math.min(10, Math.round(raw))) : 3;
      maxInput.value = String(clamped);
      await writeStoredSetting("vesper-max-concurrent", clamped);
      try { await window.API.setMaxConcurrentDownloads?.(clamped); } catch {}
      setStatus("同时下载数量已设为 " + clamped);
    };
  }
  const notifCheck = document.getElementById("set-notifications");
  if (notifCheck) {
    notifCheck.onchange = async () => {
      const enabled = notifCheck.checked;
      await writeStoredSetting("vesper-notifications", enabled ? "1" : "0");
      try { await window.API.setNotifications?.(enabled); } catch {}
      setStatus(enabled ? "已开启下载完成通知" : "已关闭下载完成通知");
    };
  }
  const clipCheck = document.getElementById("set-clipboard-watch");
  if (clipCheck) {
    clipCheck.onchange = async () => {
      const enabled = clipCheck.checked;
      await writeStoredSetting("vesper-clipboard-watcher", enabled ? "1" : "0");
      try {
        if (enabled) await window.API.startClipboardListener?.();
        else await window.API.stopClipboardListener?.();
      } catch {}
      setStatus(enabled ? "已开启剪贴板链接监听" : "已关闭剪贴板链接监听");
    };
  }
  const trayCheck = document.getElementById("set-close-to-tray");
  if (trayCheck) {
    trayCheck.onchange = async () => {
      const enabled = trayCheck.checked;
      await writeStoredSetting("vesper-close-to-tray", enabled ? "1" : "0");
      try { if (enabled) await window.API.createTrayIcon?.(); } catch {}
      setStatus(enabled ? "关闭窗口时将最小化到系统托盘" : "关闭窗口时将直接退出应用");
    };
  }
  const sleepCheck = document.getElementById("set-prevent-sleep");
  if (sleepCheck) {
    sleepCheck.onchange = async () => {
      const enabled = sleepCheck.checked;
      await writeStoredSetting("vesper-prevent-sleep", enabled ? "1" : "0");
      try { await window.API.setPowerSaveBlocker?.(enabled); } catch {}
      setStatus(enabled ? "下载期间将阻止系统休眠" : "已关闭防休眠");
    };
  }
}

function displayConfigLabel(name) {
  return window.VesperConfigEditor ? window.VesperConfigEditor.displayConfigName(name) : (name || "default-configuration");
}

function openUrlRuleModal(existingRule, currentCount) {
  const isEdit = Boolean(existingRule && existingRule.id);
  const box = el('<div class="modal-box"></div>');
  box.append(el("<h3>" + (isEdit ? "编辑 URL 自动选配规则" : "添加 URL 自动选配规则") + "</h3>"));
  const labelInput = el('<input type="text" placeholder="例如：B 站高画质" />');
  labelInput.value = existingRule?.label || "";
  const patternInput = el('<input type="text" placeholder="例如：bilibili.com 或 ^https://(www\\.)?youtube\\.com" />');
  patternInput.value = existingRule?.pattern || "";
  const regexCheck = el('<input type="checkbox" />');
  regexCheck.checked = Boolean(existingRule?.is_regex);
  const enabledCheck = el('<input type="checkbox" />');
  enabledCheck.checked = existingRule ? existingRule.enabled !== 0 && existingRule.enabled !== false : true;
  const configSelect = el("<select></select>");
  const allConfigs = state.configs && state.configs.length ? state.configs : ["default-configuration"];
  for (const name of allConfigs) {
    configSelect.append(new Option(displayConfigLabel(name), name));
  }
  if (existingRule?.configuration_name && allConfigs.includes(existingRule.configuration_name)) {
    configSelect.value = existingRule.configuration_name;
  }
  const form = el('<div class="modal-form"></div>');
  const labelWrap = el("<label>规则名称（可选）</label>");
  labelWrap.append(labelInput);
  const patternWrap = el("<label>匹配规则（域名片段或正则）</label>");
  patternWrap.append(patternInput);
  const configWrap = el("<label>命中后使用的下载配置</label>");
  configWrap.append(configSelect);
  const regexWrap = el('<label class="lib-check"></label>');
  regexWrap.append(regexCheck, document.createTextNode("使用正则表达式匹配"));
  const enabledWrap = el('<label class="lib-check"></label>');
  enabledWrap.append(enabledCheck, document.createTextNode("启用该规则"));
  const errEl = el('<div class="muted"></div>');
  form.append(labelWrap, patternWrap, configWrap, regexWrap, enabledWrap, errEl);
  const actions = el('<div class="modal-actions"></div>');
  const cancelBtn = el("<button>取消</button>");
  cancelBtn.onclick = closeModal;
  const saveBtn = el('<button class="primary">保存规则</button>');
  saveBtn.onclick = async () => {
    const pattern = patternInput.value.trim();
    if (!pattern) { errEl.textContent = "请输入匹配规则"; patternInput.focus(); return; }
    if (regexCheck.checked) {
      try { new RegExp(pattern, "i"); } catch (error) { errEl.textContent = "正则表达式无效：" + cleanError(error); return; }
    }
    try {
      await window.API.saveURLDetectionPattern({
        id: existingRule?.id,
        label: labelInput.value.trim() || null,
        pattern,
        is_regex: regexCheck.checked,
        configuration_name: configSelect.value || "default-configuration",
        enabled: enabledCheck.checked,
        order_index: existingRule ? Number(existingRule.order_index || 0) : Number(currentCount || 0),
      });
      closeModal();
      toast(isEdit ? "规则已更新" : "规则已添加");
      await loadUrlRulesSettings();
      await window.refreshUrlRules?.();
    } catch (error) {
      errEl.textContent = "保存失败：" + cleanError(error);
    }
  };
  actions.append(cancelBtn, saveBtn);
  box.append(form, actions);
  showModal(box);
  patternInput.focus();
}

async function loadUrlRulesSettings() {
  const list = document.getElementById("set-url-rules-list");
  const status = document.getElementById("set-url-rules-status");
  if (!list) return;
  try {
    const rules = (await window.API.getAllURLDetectionPatterns?.()) || [];
    state.urlRules = rules;
    list.replaceChildren();
    if (!rules.length) {
      list.append(el('<div class="muted">还没有 URL 规则。点击“添加规则”为常用站点指定配置。</div>'));
      if (status) status.textContent = "";
      return;
    }
    rules.forEach((rule, index) => {
      const rowEl = el('<div class="url-rule-item"></div>');
      const enabledInput = el('<input type="checkbox" aria-label="启用规则" />');
      enabledInput.checked = rule.enabled !== 0 && rule.enabled !== false;
      enabledInput.onchange = async () => {
        await window.API.saveURLDetectionPattern({ ...rule, enabled: enabledInput.checked });
        await loadUrlRulesSettings();
        await window.refreshUrlRules?.();
      };
      const info = el('<div class="url-rule-info"></div>');
      const title = el('<div class="url-rule-title"></div>');
      title.append(document.createTextNode(rule.label || rule.pattern));
      if (rule.is_regex) title.append(el('<span class="dl-rule-badge">正则</span>'));
      const metaText = (rule.label ? rule.pattern + " -> " : "") + displayConfigLabel(rule.configuration_name);
      const meta = el('<div class="url-rule-meta"></div>');
      meta.textContent = metaText;
      meta.title = rule.pattern + " -> " + rule.configuration_name;
      info.append(title, meta);
      const actions = el('<div class="url-rule-actions"></div>');
      const move = async (delta) => {
        const target = index + delta;
        if (target < 0 || target >= rules.length) return;
        const ids = rules.map((item) => item.id);
        const [moved] = ids.splice(index, 1);
        ids.splice(target, 0, moved);
        await window.API.reorderURLDetectionPatterns(ids);
        await loadUrlRulesSettings();
        await window.refreshUrlRules?.();
      };
      const upBtn = el("<button>上移</button>");
      upBtn.disabled = index === 0;
      upBtn.onclick = () => move(-1);
      const downBtn = el("<button>下移</button>");
      downBtn.disabled = index === rules.length - 1;
      downBtn.onclick = () => move(1);
      const editBtn = el("<button>编辑</button>");
      editBtn.onclick = () => openUrlRuleModal(rule, rules.length);
      const delBtn = el('<button class="danger">删除</button>');
      delBtn.onclick = async () => {
        await window.API.deleteURLDetectionPattern(rule.id);
        toast("已删除规则");
        await loadUrlRulesSettings();
        await window.refreshUrlRules?.();
      };
      actions.append(upBtn, downBtn, editBtn, delBtn);
      rowEl.append(enabledInput, info, actions);
      list.append(rowEl);
    });
    if (status) status.textContent = "共 " + rules.length + " 条规则，按从上到下优先级匹配。";
  } catch (error) {
    if (status) status.textContent = "读取规则失败：" + cleanError(error);
  }
}

function bindSubtitleReindexControls() {
  const startBtn = document.getElementById("set-reindex-subtitles");
  const cancelBtn = document.getElementById("set-reindex-cancel");
  const statusEl = document.getElementById("set-reindex-status");
  if (!startBtn || !cancelBtn || !statusEl) return;
  let running = false;
  const setRunning = (active) => {
    running = active;
    startBtn.disabled = active;
    cancelBtn.classList.toggle("hidden", !active);
  };
  window.API.onSubtitleReindexProgress?.((progress) => {
    if (!progress || typeof progress !== "object") return;
    const processed = Number(progress.processed || 0);
    const total = Number(progress.total || 0);
    const indexed = Number(progress.indexed || 0);
    const failed = Number(progress.failed || 0);
    if (progress.error) {
      statusEl.textContent = "重建提示：" + progress.error;
      setRunning(false);
      return;
    }
    if (progress.done) {
      setRunning(false);
      if (progress.cancelled) {
        statusEl.textContent = "已取消字幕重建（已处理 " + processed + "/" + total + "，成功索引 " + indexed + " 项）";
      } else {
        statusEl.textContent = "字幕重建完成：共处理 " + processed + "/" + total + " 项，已索引 " + indexed + " 项" + (failed ? "，失败 " + failed + " 项" : "");
      }
      return;
    }
    setRunning(true);
    statusEl.textContent = "正在重建字幕索引：" + processed + "/" + total + "（已索引 " + indexed + " 项）…";
  });
  startBtn.onclick = async () => {
    if (running) return;
    setRunning(true);
    statusEl.textContent = "正在扫描媒体库并重建字幕索引…";
    try {
      const result = await window.API.reindexSubtitlesForLibrary?.();
      if (result && result.done) {
        setRunning(false);
        statusEl.textContent = result.cancelled
          ? "已取消字幕重建（已处理 " + (result.processed || 0) + "/" + (result.total || 0) + "）"
          : "字幕重建完成：共处理 " + (result.processed || 0) + "/" + (result.total || 0) + " 项，已索引 " + (result.indexed || 0) + " 项";
      }
    } catch (error) {
      setRunning(false);
      statusEl.textContent = "字幕重建失败：" + cleanError(error);
    }
  };
  cancelBtn.onclick = async () => {
    statusEl.textContent = "正在取消字幕重建…";
    try { await window.API.cancelReindexSubtitles?.(); } catch {}
  };
}


