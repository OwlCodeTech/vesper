"use strict";

(function initVesperTheme(globalScope) {
  const VALID_CHOICES = new Set(["light", "dark", "system"]);
  let currentChoice = "light";
  let currentResolved = "light";
  let mediaQuery = null;
  const listeners = new Set();

  function resolveTheme(choice, prefersDark) {
    const normalized = VALID_CHOICES.has(choice) ? choice : "light";
    if (normalized === "system") return prefersDark ? "dark" : "light";
    return normalized;
  }

  function prefersDarkMode() {
    try { return Boolean(globalScope.matchMedia && globalScope.matchMedia("(prefers-color-scheme: dark)").matches); } catch { return false; }
  }

  function isUpgradeFromDarkOnly(storageGet) {
    const checkKey = (key) => {
      try {
        const fromApi = storageGet ? storageGet(key) : null;
        if (fromApi !== null && fromApi !== undefined && fromApi !== "") return true;
      } catch {}
      try {
        const fromLocal = globalScope.localStorage?.getItem(key);
        if (fromLocal !== null && fromLocal !== undefined && fromLocal !== "") return true;
      } catch {}
      return false;
    };
    return checkKey("vesper-last-view") || checkKey("vesper-lib-view");
  }

  function applyTheme(choice) {
    currentChoice = VALID_CHOICES.has(choice) ? choice : "light";
    currentResolved = resolveTheme(currentChoice, prefersDarkMode());
    if (globalScope.document?.documentElement) {
      globalScope.document.documentElement.dataset.theme = currentResolved;
    }
    try {
      globalScope.localStorage?.setItem("ui.theme", currentChoice);
      globalScope.localStorage?.setItem("vesper-theme-resolved", currentResolved);
    } catch {}
    try { globalScope.API?.setTitleBarTheme?.(currentResolved); } catch {}
    for (const fn of listeners) {
      try { fn({ choice: currentChoice, resolved: currentResolved }); } catch {}
    }
    return currentResolved;
  }

  async function initTheme() {
    const apiGet = (key) => globalScope.API?.getItem?.(key);
    let saved = null;
    try { saved = apiGet("ui.theme"); } catch {}
    if (!VALID_CHOICES.has(saved)) {
      try { saved = globalScope.localStorage?.getItem("ui.theme"); } catch {}
    }
    const initial = VALID_CHOICES.has(saved) ? saved : (isUpgradeFromDarkOnly(apiGet) ? "dark" : "light");
    applyTheme(initial);
    if (!mediaQuery && globalScope.matchMedia) {
      mediaQuery = globalScope.matchMedia("(prefers-color-scheme: dark)");
      const onMediaChange = () => { if (currentChoice === "system") applyTheme("system"); };
      if (mediaQuery.addEventListener) mediaQuery.addEventListener("change", onMediaChange);
      else if (mediaQuery.addListener) mediaQuery.addListener(onMediaChange);
    }
    if (globalScope.addEventListener) {
      globalScope.addEventListener("storage", (event) => {
        if (event.key === "ui.theme" && VALID_CHOICES.has(event.newValue) && event.newValue !== currentChoice) {
          applyTheme(event.newValue);
        }
      });
    }
    return { choice: currentChoice, resolved: currentResolved };
  }

  async function setTheme(choice) {
    const resolved = applyTheme(choice);
    try { await globalScope.API?.setItem?.("ui.theme", currentChoice); } catch {}
    return { choice: currentChoice, resolved };
  }

  function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  const exported = {
    resolveTheme,
    isUpgradeFromDarkOnly,
    initTheme,
    applyTheme,
    setTheme,
    subscribe,
    getThemeChoice: () => currentChoice,
    getResolvedTheme: () => currentResolved,
  };

  if (typeof module !== "undefined" && module.exports) module.exports = exported;
  else globalScope.VesperTheme = exported;
})(typeof window !== "undefined" ? window : globalThis);
