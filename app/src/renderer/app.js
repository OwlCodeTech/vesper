"use strict";

/* ---------- 导航 ---------- */
function showView(name) {
  for (const view of document.querySelectorAll(".view")) view.classList.toggle("active", view.id === name);
  for (const button of document.querySelectorAll("#main-nav button[data-view], .sidebar-footer button[data-view]")) {
    button.classList.toggle("active", button.dataset.view === name);
  }
  window.VesperStore.app.set({ view: name });
  try { localStorage.setItem("vesper-last-view", name); window.API.setItem("vesper-last-view", name); } catch {}
  const page = window.VesperPages[name];
  if (page && typeof page.onShow === "function") page.onShow();
}

/* ---------- 启动 ---------- */
async function boot() {
  await window.VesperTheme?.initTheme?.();
  window.VesperIcons?.hydrateIcons?.(document);
  const route = new URLSearchParams(location.search);
  if (route.get("page") === "player") { await playerPage(route.get("value")); return; }
  if (route.get("log") !== null || route.get("page") === "log") { logPage(route.get("value")); return; }

  const [configData, availableConfigs, downloadItems] = await Promise.all([
    window.API.loadConfigQuiet("default-configuration"),
    window.API.loadAvailableConfigs(),
    window.API.getDownloadState(),
  ]);
  state.config = configData;
  state.configs = ["default-configuration", ...(availableConfigs || []).filter((name) => name !== "default-configuration")];
  for (const select of [document.getElementById("config"), document.getElementById("sub-config")]) {
    if (!select) continue;
    const labelOf = (name) => window.VesperConfigEditor ? window.VesperConfigEditor.displayConfigName(name) : name;
    select.replaceChildren(new Option(labelOf("default-configuration"), "default-configuration"));
    for (const name of state.configs) if (name !== "default-configuration") select.append(new Option(name, name));
  }
  for (const item of downloadItems || []) state.downloads[item.metadata.id] = item;
  document.querySelectorAll("#main-nav [data-view]").forEach((button) => button.onclick = () => showView(button.dataset.view));
  const settingsBtn = document.querySelector(".sidebar-footer button[data-view='settings']");
  if (settingsBtn) settingsBtn.onclick = () => showView("settings");
  const statusBtn = document.getElementById("sidebar-status");
  if (statusBtn) statusBtn.onclick = () => showView("settings");
  const sidebar = document.getElementById("app-sidebar");
  const sidebarToggle = document.getElementById("sidebar-toggle");
  if (sidebar && sidebarToggle) {
    try {
      if (localStorage.getItem("vesper-sidebar-compact") === "1") sidebar.classList.add("is-compact");
    } catch {}
    sidebarToggle.onclick = () => {
      const narrow = window.innerWidth < 1100;
      if (narrow) {
        sidebar.classList.toggle("is-expanded");
        sidebar.classList.remove("is-compact");
      } else {
        const compact = sidebar.classList.toggle("is-compact");
        sidebar.classList.remove("is-expanded");
        try { localStorage.setItem("vesper-sidebar-compact", compact ? "1" : "0"); } catch {}
      }
    };
  }
  if (/Windows/i.test(navigator.userAgent || "")) {
    document.querySelector(".app-shell")?.classList.add("has-native-overlay");
  }
  window.API.onServerEvent?.((event) => {
    const dot = document.getElementById("sidebar-lan-dot");
    const text = document.getElementById("sidebar-status-text");
    if (!dot || !text) return;
    const running = event?.type === "started" || event?.running === true;
    dot.classList.toggle("online", running);
    text.textContent = running ? "局域网已开启" : "本地模式";
  });
  document.getElementById("win-minimize").onclick = () => window.API.minimizeApp();
  document.getElementById("win-maximize").onclick = () => window.API.maximizeApp();
  document.getElementById("win-close").onclick = () => {
    const closeToTray = (window.API.getItem?.("vesper-close-to-tray") ?? localStorage.getItem("vesper-close-to-tray")) === "1";
    if (closeToTray) {
      window.API.createTrayIcon?.();
      window.API.minimizeToTray?.();
      return;
    }
    window.API.quitApp();
  };


  for (const name of ["downloads", "tools", "subscriptions", "settings", "library"]) await window.VesperPages[name].mount();
  try { performance?.mark?.("vesper:first-screen"); } catch {}
  try {
    const last = window.API.getItem("vesper-last-view") || localStorage.getItem("vesper-last-view");
    if (last === "library" && await librarySetting("reopenLastLibraryQueue", false)) showView("library");
  } catch {}
}

boot();
