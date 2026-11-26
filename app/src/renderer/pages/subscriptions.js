"use strict";

// 订阅页：列表、筛选、编辑、立即检查。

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
  const configLabel = (name) => window.VesperConfigEditor ? window.VesperConfigEditor.displayConfigName(name) : (name || "默认配置");
  for (const sub of visible) {
    const card = el('<article class="card"></article>');
    const row = el('<div class="sub-row"></div>');
    const avatar = el('<div class="sub-avatar" aria-hidden="true">' + esc((sub.name || sub.url || "S").trim()[0].toUpperCase()) + "</div>");
    row.append(avatar);
    const body = el('<div class="grow"></div>');
    body.append(el("<h3>" + esc(sub.name) + "</h3>"));
    body.append(el('<div class="meta">' + esc(sub.url) + "</div>"));
    body.append(el('<div class="meta">每 ' + esc(sub.interval) + " " + esc(({ minutes: "分钟", hours: "小时", days: "天" })[sub.intervalUnit] || sub.intervalUnit) + " 检查 · " + esc(configLabel(sub.configuration || "default-configuration")) + (sub.archive ? " · " + esc(sub.archive) : "") + "</div>"));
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
    const openSubMenu = (x, y) => {
      if (!window.VesperUI?.openContextMenu) return;
      window.VesperUI.openContextMenu(x, y, [
        { label: "立即检查", icon: "refresh-cw", onClick: () => runNow.click() },
        { label: "编辑订阅", icon: "sliders", onClick: () => openSubscriptionEditor(sub) },
        { label: sub.isPaused ? "恢复订阅" : "暂停订阅", icon: sub.isPaused ? "play" : "pause", onClick: () => pause.click() },
        { separator: true },
        { label: "删除订阅", icon: "trash-2", danger: true, onClick: () => remove.click() },
      ]);
    };
    const moreBtn = el('<button class="ui-btn-icon" title="更多操作" aria-label="更多操作"></button>');
    moreBtn.innerHTML = window.VesperIcons ? window.VesperIcons.iconSvg("more-horizontal", { size: 15 }) : "更多";
    moreBtn.onclick = (event) => {
      event.stopPropagation();
      const rect = moreBtn.getBoundingClientRect();
      openSubMenu(rect.left, rect.bottom + 4);
    };
    card.oncontextmenu = (event) => {
      if (!window.VesperUI?.openContextMenu) return;
      event.preventDefault();
      openSubMenu(event.clientX, event.clientY);
    };
    row.append(runNow, pause, edit, moreBtn);
    card.append(row);
    list.append(card);
  }
}

function openSubscriptionEditor(sub) {
  const isNew = !sub;
  const draft = sub || { name: "", url: "", interval: 1, intervalUnit: "hours", configuration: "default-configuration", onlyNew: true };
  const modal = document.getElementById("lib-modal");
  modal.classList.remove("hidden");
  modal.replaceChildren();
  const box = el('<div class="lib-modal-box" style="width:560px"></div>');
  box.append(el("<h3>" + (isNew ? "添加订阅" : "编辑订阅") + "</h3>"));
  const addField = (labelText, input) => {
    const label = el("<label>" + esc(labelText) + "</label>");
    label.append(input);
    box.append(label);
    return input;
  };
  const nameInput = el('<input placeholder="例如：某频道更新（填网址后可自动补全）" />'); nameInput.value = draft.name || "";
  const urlInput = el('<input placeholder="https://..." />'); urlInput.value = draft.url || "";
  urlInput.onblur = () => {
    if (nameInput.value.trim() || !urlInput.value.trim()) return;
    try {
      const parsed = new URL(urlInput.value.trim());
      const seg = parsed.pathname.split("/").filter(Boolean).pop();
      nameInput.value = decodeURIComponent(seg || parsed.hostname.replace(/^www\./i, ""));
    } catch {}
  };
  const intervalInput = el('<input type="number" min="1" />'); intervalInput.value = String(draft.interval || 1);
  const unitSelect = el("<select></select>");
  for (const [value, label] of [["minutes", "分钟"], ["hours", "小时"], ["days", "天"]]) unitSelect.append(new Option(label, value, false, (draft.intervalUnit || "days") === value));
  const configSelect = el("<select></select>");
  const labelOf = (n) => window.VesperConfigEditor ? window.VesperConfigEditor.displayConfigName(n) : n;
  for (const name of state.configs || ["default-configuration"]) configSelect.append(new Option(labelOf(name), name, false, (draft.configuration || "default-configuration") === name));
  const onlyNewInput = el('<input type="checkbox" />');
  onlyNewInput.checked = draft.onlyNew !== false;
  addField("名称", nameInput);
  addField("网址", urlInput);
  addField("检查周期", intervalInput);
  addField("周期单位", unitSelect);
  addField("下载配置", configSelect);
  const onlyNewWrap = el('<label class="lib-check"></label>');
  onlyNewWrap.append(onlyNewInput, document.createTextNode("只下载新发布的视频（跳过历史归档）"));
  box.append(onlyNewWrap);
  const acts = el('<div class="lib-modal-actions"></div>');
  const cancel = el("<button>取消</button>");
  cancel.onclick = () => modal.classList.add("hidden");
  const save = el('<button class="primary">' + (isNew ? "创建订阅" : "保存") + "</button>");
  save.onclick = async () => {
    const name = nameInput.value.trim();
    const url = urlInput.value.trim();
    if (!name || !window.SubscriptionSchedule.isValidSubscriptionUrl(url)) { toast("请填写名称和有效的 http(s) 网址", 4000); return; }
    try {
      if (isNew) {
        await window.API.addSubscription({
          id: "sub-" + Date.now().toString(36),
          name,
          url,
          configuration: configSelect.value,
          interval: Number(intervalInput.value) || 1,
          intervalUnit: unitSelect.value,
          onlyNew: onlyNewInput.checked,
          lastDownload: 0,
          isPaused: false,
        });
      } else {
        await window.API.updateSubscription({ ...draft, name, url, interval: Number(intervalInput.value) || 1, intervalUnit: unitSelect.value, configuration: configSelect.value, onlyNew: onlyNewInput.checked });
      }
      modal.classList.add("hidden");
      await loadSubscriptions();
      toast(isNew ? "订阅已添加" : "订阅已更新");
    } catch (error) {
      toast((isNew ? "添加失败：" : "更新失败：") + error.message, 4000);
    }
  };
  acts.append(cancel, save);
  box.append(acts);
  modal.append(box);
  urlInput.focus();
}

function bindSubscriptionControls() {
  const addBtn = document.getElementById("sub-add-btn");
  if (addBtn) addBtn.onclick = () => openSubscriptionEditor(null);
  const banner = document.getElementById("sub-bg-banner");
  const dismissBtn = document.getElementById("sub-bg-dismiss");
  const gotoTrayBtn = document.getElementById("sub-goto-tray");
  if (banner) {
    try { if (localStorage.getItem("vesper-sub-banner-dismissed") === "1") banner.classList.add("hidden"); } catch {}
  }
  if (dismissBtn && banner) {
    dismissBtn.onclick = () => {
      banner.classList.add("hidden");
      try { localStorage.setItem("vesper-sub-banner-dismissed", "1"); } catch {}
    };
  }
  if (gotoTrayBtn) {
    gotoTrayBtn.onclick = () => {
      showView("settings");
      window.selectSettingsGroup?.("general");
    };
  }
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

/* 页面入口 */
window.VesperPages.subscriptions = {
  mount() {
    bindSubscriptionControls();
    window.API.onSubscriptionsLoaded((items) => {
      if (!Array.isArray(items)) return;
      state.subscriptions = items;
      if (document.querySelector(".view.active")?.id === "subscriptions") renderSubscriptions();
    });
  },
  onShow() { loadSubscriptions(); },
};
