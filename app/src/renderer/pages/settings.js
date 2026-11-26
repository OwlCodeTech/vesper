"use strict";

// 设置页：媒体库设置、下载配置、备份、配对设备、关于。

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
  loadSystemPreferences().catch(() => {});
  loadUrlRulesSettings().catch(() => {});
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

let activeSettingsGroup = "all";

function filterSettings() {
  const input = document.getElementById("settings-search");
  if (!input) return;
  const query = String(input.value || "").trim();
  const cards = [...document.querySelectorAll("#settings .settings-card")];
  let visible = 0;
  for (const card of cards) {
    const group = card.dataset.settingsGroup || "all";
    const inSelectedGroup = query.length > 0 || activeSettingsGroup === "all" || group === activeSettingsGroup;
    if (!inSelectedGroup) {
      card.classList.add("hidden");
      continue;
    }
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

function selectSettingsGroup(group) {
  activeSettingsGroup = group || "all";
  document.querySelectorAll("#settings-nav [data-settings-group]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.settingsGroup === activeSettingsGroup);
  });
  filterSettings();
}
window.selectSettingsGroup = selectSettingsGroup;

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

function bindReleaseChecks() {
  const input = document.getElementById("set-update-source");
  const save = document.getElementById("set-update-save");
  const check = document.getElementById("set-update-check");
  const download = document.getElementById("set-update-download");
  const status = document.getElementById("set-update-status");
  const storageKey = "vesper-update-source";
  let savedAddress = window.API.getItem(storageKey) || "";
  input.value = savedAddress;

  const refresh = () => {
    check.textContent = savedAddress ? "检查更新" : "未配置更新地址";
    check.disabled = !savedAddress || input.value.trim() !== savedAddress;
    download.classList.add("hidden");
    status.textContent = "";
  };
  refresh();
  input.oninput = refresh;
  save.onclick = async () => {
    const address = input.value.trim();
    if (address && (!input.checkValidity() || !/^https?:\/\//i.test(address))) {
      status.textContent = "请输入有效的 HTTP 或 HTTPS 地址";
      return;
    }
    save.disabled = true;
    try {
      await window.API.setItem(storageKey, address);
      savedAddress = address;
      refresh();
      status.textContent = address ? "更新地址已保存" : "更新地址已清除";
    } catch (error) {
      status.textContent = "保存失败：" + cleanError(error.message);
    } finally {
      save.disabled = false;
    }
  };
  check.onclick = async () => {
    check.disabled = true;
    save.disabled = true;
    input.disabled = true;
    download.classList.add("hidden");
    status.textContent = "正在检查更新…";
    try {
      const release = await window.API.checkForUpdate(savedAddress);
      if (release.status === "available") {
        status.textContent = "发现新版本 " + release.version;
        download.onclick = () => window.API.openExternal(release.downloadUrl).catch((error) => {
          status.textContent = "打开下载页失败：" + cleanError(error.message);
        });
        download.classList.remove("hidden");
      } else {
        status.textContent = "当前已是最新版本 " + release.currentVersion;
      }
    } catch (error) {
      status.textContent = "检查更新失败：" + cleanError(error.message);
    } finally {
      input.disabled = false;
      save.disabled = false;
      check.disabled = false;
    }
  };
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
    const labelOf = (name) => window.VesperConfigEditor ? window.VesperConfigEditor.displayConfigName(name) : name;
    for (const select of [document.getElementById("config"), document.getElementById("sub-config")]) {
      if (!select) continue;
      const current = select.value;
      select.replaceChildren(...names.map((name) => new Option(labelOf(name), name)));
      select.value = names.includes(current) ? current : "default-configuration";
    }
    window.updateDownloadConfigSummary?.(false);
  };
  const afterConfigChange = async (selectName) => {
    const names = await refreshConfigSelect();
    syncConfigPickers(names);
    if (selectName && names.includes(selectName)) document.getElementById("set-config-select").value = selectName;
  };
  const editConfigBtn = document.getElementById("set-config-edit");
  if (editConfigBtn) {
    editConfigBtn.onclick = () => {
      const selected = document.getElementById("set-config-select")?.value || "default-configuration";
      window.VesperConfigEditor?.openConfigEditor?.(selected);
    };
  }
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
      depStatus.textContent = label + " 安装失败：" + cleanError(error);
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
  const themeSelect = document.getElementById("set-theme");
  if (themeSelect && window.VesperTheme) {
    themeSelect.value = window.VesperTheme.getThemeChoice();
    themeSelect.onchange = () => window.VesperTheme.setTheme(themeSelect.value);
    window.VesperTheme.subscribe(({ choice }) => { themeSelect.value = choice; });
  }
  bindSystemPreferences();
  bindSubtitleReindexControls();
  bindReleaseChecks();
  document.querySelectorAll("#settings-nav [data-settings-group]").forEach((btn) => {
    btn.onclick = () => selectSettingsGroup(btn.dataset.settingsGroup);
  });
  const addRuleBtn = document.getElementById("set-url-rule-add");
  if (addRuleBtn) {
    addRuleBtn.onclick = () => openUrlRuleModal(null, (state.urlRules || []).length);
  }
}

/* 页面入口 */
window.VesperPages.settings = {
  mount() {
    bindAboutAction();
    bindSettingsControls();
  },
  onShow() { loadSettings(); },
};
