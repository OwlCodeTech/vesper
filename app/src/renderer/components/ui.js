"use strict";

(function initVesperUI(globalScope) {
  const MAX_TOASTS = 3;
  let activeMenu = null;

  function ensureToastStack() {
    const doc = globalScope.document;
    if (!doc) return null;
    let stack = doc.getElementById("ui-toast-stack");
    if (!stack) {
      stack = doc.createElement("div");
      stack.id = "ui-toast-stack";
      stack.className = "ui-toast-stack";
      stack.setAttribute("role", "status");
      stack.setAttribute("aria-live", "polite");
      doc.body.appendChild(stack);
    }
    return stack;
  }

  function showToast(message, opts = {}) {
    const stack = ensureToastStack();
    if (!stack) return null;
    const type = opts.type || "info";
    const duration = typeof opts.duration === "number" ? opts.duration : (type === "error" ? 6000 : type === "success" ? 2400 : 3200);
    while (stack.children.length >= MAX_TOASTS) stack.firstElementChild.remove();

    const item = globalScope.document.createElement("div");
    item.className = "ui-toast ui-toast-" + type;
    const text = globalScope.document.createElement("span");
    text.className = "ui-toast-msg";
    text.textContent = String(message || "");
    item.appendChild(text);

    if (opts.detail || opts.actionLabel) {
      const action = globalScope.document.createElement("button");
      action.type = "button";
      action.className = "ui-btn ui-btn-ghost ui-btn-sm";
      action.textContent = opts.actionLabel || "复制详情";
      action.onclick = () => {
        if (typeof opts.onAction === "function") opts.onAction();
        else if (opts.detail && globalScope.navigator?.clipboard?.writeText) {
          globalScope.navigator.clipboard.writeText(String(opts.detail)).catch(() => {});
        }
      };
      item.appendChild(action);
    }

    const close = globalScope.document.createElement("button");
    close.type = "button";
    close.className = "ui-btn ui-btn-icon ui-btn-ghost ui-btn-xs";
    close.setAttribute("aria-label", "关闭提示");
    if (globalScope.VesperIcons) close.appendChild(globalScope.VesperIcons.icon("x", { size: 14 }));
    const dismiss = () => { item.classList.add("leaving"); setTimeout(() => item.remove(), 160); };
    close.onclick = dismiss;
    item.appendChild(close);
    stack.appendChild(item);

    if (duration > 0) setTimeout(dismiss, duration);
    return { dismiss, element: item };
  }

  function closeContextMenu() {
    if (activeMenu) {
      activeMenu.cleanup();
      activeMenu = null;
    }
  }

  function openContextMenu(x, y, items) {
    closeContextMenu();
    const doc = globalScope.document;
    if (!doc || !Array.isArray(items) || !items.length) return null;
    const menu = doc.createElement("div");
    menu.className = "ui-context-menu";
    menu.setAttribute("role", "menu");
    for (const entry of items) {
      if (entry.separator) {
        const sep = doc.createElement("div");
        sep.className = "ui-context-sep";
        menu.appendChild(sep);
        continue;
      }
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "ui-context-item" + (entry.danger ? " danger" : "");
      btn.setAttribute("role", "menuitem");
      btn.disabled = Boolean(entry.disabled);
      if (entry.icon && globalScope.VesperIcons) btn.appendChild(globalScope.VesperIcons.icon(entry.icon, { size: 14 }));
      const label = doc.createElement("span");
      label.textContent = entry.label;
      btn.appendChild(label);
      btn.onclick = () => {
        closeContextMenu();
        if (typeof entry.onClick === "function") entry.onClick();
      };
      menu.appendChild(btn);
    }
    doc.body.appendChild(menu);
    const rect = menu.getBoundingClientRect();
    const maxX = Math.max(8, (globalScope.innerWidth || 1000) - rect.width - 8);
    const maxY = Math.max(8, (globalScope.innerHeight || 700) - rect.height - 8);
    menu.style.left = Math.min(Math.max(8, x), maxX) + "px";
    menu.style.top = Math.min(Math.max(8, y), maxY) + "px";

    const onOutside = (event) => { if (!menu.contains(event.target)) closeContextMenu(); };
    const onKey = (event) => { if (event.key === "Escape") closeContextMenu(); };
    setTimeout(() => {
      doc.addEventListener("mousedown", onOutside);
      doc.addEventListener("keydown", onKey);
    }, 0);
    activeMenu = {
      element: menu,
      cleanup() {
        doc.removeEventListener("mousedown", onOutside);
        doc.removeEventListener("keydown", onKey);
        menu.remove();
      },
    };
    return activeMenu;
  }

  function createEmptyState({ icon = "info", title = "", description = "", actionLabel = "", onAction = null, variant = "empty" } = {}) {
    const doc = globalScope.document;
    if (!doc) return null;
    const box = doc.createElement("div");
    box.className = "ui-empty-state ui-empty-" + variant;
    if (variant === "loading") {
      for (let i = 0; i < 3; i++) {
        const bar = doc.createElement("div");
        bar.className = "ui-skeleton-line";
        box.appendChild(bar);
      }
      return box;
    }
    if (globalScope.VesperIcons) {
      const iconWrap = doc.createElement("div");
      iconWrap.className = "ui-empty-icon";
      iconWrap.appendChild(globalScope.VesperIcons.icon(icon, { size: 42 }));
      box.appendChild(iconWrap);
    }
    if (title) {
      const heading = doc.createElement("div");
      heading.className = "ui-empty-title";
      heading.textContent = title;
      box.appendChild(heading);
    }
    if (description) {
      const desc = doc.createElement("div");
      desc.className = "ui-empty-desc";
      desc.textContent = description;
      box.appendChild(desc);
    }
    if (actionLabel && typeof onAction === "function") {
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "primary";
      btn.textContent = actionLabel;
      btn.onclick = onAction;
      box.appendChild(btn);
    }
    return box;
  }

  function createProgress({ value = 0, indeterminate = false, state = "" } = {}) {
    const doc = globalScope.document;
    if (!doc) return null;
    const wrap = doc.createElement("div");
    wrap.className = "ui-progress" + (indeterminate ? " indeterminate" : "") + (state ? " is-" + state : "");
    const fill = doc.createElement("div");
    fill.className = "ui-progress-fill";
    if (!indeterminate) fill.style.width = Math.max(0, Math.min(100, Number(value) || 0)) + "%";
    wrap.appendChild(fill);
    return wrap;
  }

  const exported = {
    MAX_TOASTS,
    showToast,
    openContextMenu,
    closeContextMenu,
    createEmptyState,
    createProgress,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = exported;
  else globalScope.VesperUI = exported;
})(typeof window !== "undefined" ? window : globalThis);
