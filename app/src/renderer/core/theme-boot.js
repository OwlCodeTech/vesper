"use strict";

(function bootThemeBeforePaint() {
  try {
    var resolved = localStorage.getItem("vesper-theme-resolved");
    if (resolved !== "light" && resolved !== "dark") {
      var choice = localStorage.getItem("ui.theme");
      if (choice === "light" || choice === "dark") {
        resolved = choice;
      } else if (choice === "system") {
        resolved = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
      } else {
        var legacyUpgrade = Boolean(localStorage.getItem("vesper-last-view") || localStorage.getItem("vesper-lib-view"));
        resolved = legacyUpgrade ? "dark" : "light";
      }
    }
    document.documentElement.dataset.theme = resolved;
  } catch {}
})();
