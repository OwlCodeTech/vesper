"use strict";

(function renderDevComponents() {
  if (!window.VesperTheme || !window.VesperIcons || !window.VesperUI) return;
  window.VesperTheme.initTheme();
  const sel = document.getElementById("dev-theme");
  if (sel) {
    sel.value = window.VesperTheme.getThemeChoice();
    sel.onchange = () => window.VesperTheme.setTheme(sel.value);
  }
  const root = document.getElementById("dev-root");
  if (!root) return;

  const iconCard = document.createElement("section");
  iconCard.className = "card";
  const iconTitle = document.createElement("h2");
  iconTitle.textContent = "SVG 图标集 (" + Object.keys(window.VesperIcons.PATHS).length + ")";
  iconCard.appendChild(iconTitle);
  const iconRow = document.createElement("div");
  iconRow.className = "row";
  for (const name of Object.keys(window.VesperIcons.PATHS)) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ui-btn ui-btn-icon ui-btn-ghost";
    btn.setAttribute("aria-label", name);
    btn.title = name;
    btn.appendChild(window.VesperIcons.icon(name, { size: 18 }));
    iconRow.appendChild(btn);
  }
  iconCard.appendChild(iconRow);
  root.appendChild(iconCard);

  const feedbackCard = document.createElement("section");
  feedbackCard.className = "card";
  const fbTitle = document.createElement("h2");
  fbTitle.textContent = "进度条 / Toast / 空状态";
  feedbackCard.appendChild(fbTitle);
  feedbackCard.appendChild(window.VesperUI.createProgress({ value: 64 }));
  feedbackCard.appendChild(document.createElement("br"));
  feedbackCard.appendChild(window.VesperUI.createProgress({ indeterminate: true }));
  feedbackCard.appendChild(window.VesperUI.createEmptyState({
    icon: "download",
    title: "暂无下载任务",
    description: "粘贴视频链接即可开始解析并下载。",
    actionLabel: "显示 Toast",
    onAction: () => window.VesperUI.showToast("组件演示提示", { type: "success" }),
  }));
  root.appendChild(feedbackCard);
})();
