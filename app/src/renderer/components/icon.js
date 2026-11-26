"use strict";

(function initVesperIcons(globalScope) {
  const SVG_NS = "http://www.w3.org/2000/svg";

  // Lucide-compatible 24x24 geometric path definitions (1.75px stroke).
  const PATHS = {
    download: ['<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>', '<polyline points="7 10 12 15 17 10"/>', '<line x1="12" y1="15" x2="12" y2="3"/>'],
    scissors: ['<circle cx="6" cy="6" r="3"/>', '<circle cx="6" cy="18" r="3"/>', '<line x1="20" y1="4" x2="8.12" y2="15.88"/>', '<line x1="14.47" y1="14.48" x2="20" y2="20"/>', '<line x1="8.12" y1="8.12" x2="12" y2="12"/>'],
    library: ['<rect x="3" y="3" width="7" height="7" rx="1"/>', '<rect x="14" y="3" width="7" height="7" rx="1"/>', '<rect x="14" y="14" width="7" height="7" rx="1"/>', '<rect x="3" y="14" width="7" height="7" rx="1"/>'],
    rss: ['<path d="M4 11a9 9 0 0 1 9 9"/>', '<path d="M4 4a16 16 0 0 1 16 16"/>', '<circle cx="5" cy="19" r="1"/>'],
    settings: ['<circle cx="12" cy="12" r="3"/>', '<path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>'],
    play: ['<polygon points="6 4 20 12 6 20 6 4"/>'],
    pause: ['<rect x="6" y="4" width="4" height="16" rx="1"/>', '<rect x="14" y="4" width="4" height="16" rx="1"/>'],
    square: ['<rect x="4" y="4" width="16" height="16" rx="2"/>'],
    x: ['<line x1="18" y1="6" x2="6" y2="18"/>', '<line x1="6" y1="6" x2="18" y2="18"/>'],
    minus: ['<line x1="5" y1="12" x2="19" y2="12"/>'],
    maximize: ['<rect x="4" y="4" width="16" height="16" rx="1.5"/>'],
    restore: ['<rect x="4" y="7" width="13" height="13" rx="1.5"/>', '<path d="M8 7V5a1.5 1.5 0 0 1 1.5-1.5h9A1.5 1.5 0 0 1 20 5v9a1.5 1.5 0 0 1-1.5 1.5H17"/>'],
    star: ['<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>'],
    grid: ['<rect x="3" y="3" width="7" height="7" rx="1"/>', '<rect x="14" y="3" width="7" height="7" rx="1"/>', '<rect x="14" y="14" width="7" height="7" rx="1"/>', '<rect x="3" y="14" width="7" height="7" rx="1"/>'],
    list: ['<line x1="8" y1="6" x2="21" y2="6"/>', '<line x1="8" y1="12" x2="21" y2="12"/>', '<line x1="8" y1="18" x2="21" y2="18"/>', '<circle cx="4" cy="6" r="1"/>', '<circle cx="4" cy="12" r="1"/>', '<circle cx="4" cy="18" r="1"/>'],
    music: ['<path d="M9 18V5l12-2v13"/>', '<circle cx="6" cy="18" r="3"/>', '<circle cx="18" cy="16" r="3"/>'],
    image: ['<rect x="3" y="3" width="18" height="18" rx="2"/>', '<circle cx="8.5" cy="8.5" r="1.5"/>', '<polyline points="21 15 16 10 5 21"/>'],
    film: ['<rect x="2" y="2" width="20" height="20" rx="2.18"/>', '<line x1="7" y1="2" x2="7" y2="22"/>', '<line x1="17" y1="2" x2="17" y2="22"/>', '<line x1="2" y1="12" x2="22" y2="12"/>'],
    "list-video": ['<path d="M12 12H3"/>', '<path d="M16 6H3"/>', '<path d="M12 18H3"/>', '<polygon points="16 12 22 15.5 16 19 16 12"/>'],
    search: ['<circle cx="11" cy="11" r="8"/>', '<line x1="21" y1="21" x2="16.65" y2="16.65"/>'],
    filter: ['<polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/>'],
    "chevron-down": ['<polyline points="6 9 12 15 18 9"/>'],
    "chevron-left": ['<polyline points="15 18 9 12 15 6"/>'],
    "chevron-right": ['<polyline points="9 18 15 12 9 6"/>'],
    "panel-left": ['<rect x="3" y="3" width="18" height="18" rx="2"/>', '<line x1="9" y1="3" x2="9" y2="21"/>'],
    "refresh-cw": ['<polyline points="23 4 23 10 17 10"/>', '<path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>'],
    "trash-2": ['<polyline points="3 6 5 6 21 6"/>', '<path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>'],
    copy: ['<rect x="9" y="9" width="13" height="13" rx="2"/>', '<path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>'],
    "edit-3": ['<path d="M12 20h9"/>', '<path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>'],
    plus: ['<line x1="12" y1="5" x2="12" y2="19"/>', '<line x1="5" y1="12" x2="19" y2="12"/>'],
    check: ['<polyline points="20 6 9 17 4 12"/>'],
    "alert-triangle": ['<path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/>', '<line x1="12" y1="9" x2="12" y2="13"/>', '<line x1="12" y1="17" x2="12.01" y2="17"/>'],
    info: ['<circle cx="12" cy="12" r="10"/>', '<line x1="12" y1="16" x2="12" y2="12"/>', '<line x1="12" y1="8" x2="12.01" y2="8"/>'],
    "external-link": ['<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>', '<polyline points="15 3 21 3 21 9"/>', '<line x1="10" y1="14" x2="21" y2="3"/>'],
    "folder-open": ['<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>'],
    wifi: ['<path d="M5 12.55a11 11 0 0 1 14.08 0"/>', '<path d="M1.42 9a16 16 0 0 1 21.16 0"/>', '<path d="M8.53 16.11a6 6 0 0 1 6.95 0"/>', '<line x1="12" y1="20" x2="12.01" y2="20"/>'],
    sliders: ['<line x1="4" y1="21" x2="4" y2="14"/>', '<line x1="4" y1="10" x2="4" y2="3"/>', '<line x1="12" y1="21" x2="12" y2="12"/>', '<line x1="12" y1="8" x2="12" y2="3"/>', '<line x1="20" y1="21" x2="20" y2="16"/>', '<line x1="20" y1="12" x2="20" y2="3"/>', '<line x1="1" y1="14" x2="7" y2="14"/>', '<line x1="9" y1="8" x2="15" y2="8"/>', '<line x1="17" y1="16" x2="23" y2="16"/>'],
    "more-horizontal": ['<circle cx="12" cy="12" r="1"/>', '<circle cx="19" cy="12" r="1"/>', '<circle cx="5" cy="12" r="1"/>'],
    sun: ['<circle cx="12" cy="12" r="5"/>', '<line x1="12" y1="1" x2="12" y2="3"/>', '<line x1="12" y1="21" x2="12" y2="23"/>', '<line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/>', '<line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/>', '<line x1="1" y1="12" x2="3" y2="12"/>', '<line x1="21" y1="12" x2="23" y2="12"/>', '<line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/>', '<line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>'],
    moon: ['<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>'],
    monitor: ['<rect x="2" y="3" width="20" height="14" rx="2"/>', '<line x1="8" y1="21" x2="16" y2="21"/>', '<line x1="12" y1="17" x2="12" y2="21"/>'],
    "file-text": ['<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>', '<polyline points="14 2 14 8 20 8"/>', '<line x1="16" y1="13" x2="8" y2="13"/>', '<line x1="16" y1="17" x2="8" y2="17"/>'],
    layers: ['<polygon points="12 2 2 7 12 12 22 7 12 2"/>', '<polyline points="2 17 12 22 22 17"/>', '<polyline points="2 12 12 17 22 12"/>'],
    wrench: ['<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>'],
    link: ['<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/>', '<path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>'],
    upload: ['<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>', '<polyline points="17 8 12 3 7 8"/>', '<line x1="12" y1="3" x2="12" y2="15"/>'],
    "chevron-up": ['<polyline points="18 15 12 9 6 15"/>'],
  };

  function iconSvg(name, opts = {}) {
    const size = Number(opts.size) || 16;
    const cls = opts.className ? "ui-icon " + opts.className : "ui-icon";
    const fill = opts.filled ? "currentColor" : "none";
    const body = (PATHS[name] || PATHS.info).join("");
    return '<svg class="' + cls + '" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="' + fill + '" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + body + "</svg>";
  }

  function icon(name, opts = {}) {
    const doc = globalScope.document;
    if (!doc) return null;
    const wrap = doc.createElement("span");
    wrap.innerHTML = iconSvg(name, opts);
    return wrap.firstElementChild;
  }

  function hydrateIcons(root) {
    const scope = root || globalScope.document;
    if (!scope || !scope.querySelectorAll) return;
    for (const node of scope.querySelectorAll("[data-icon]")) {
      const name = node.getAttribute("data-icon");
      const size = Number(node.getAttribute("data-icon-size")) || 16;
      const filled = node.getAttribute("data-icon-filled") === "true";
      const svg = icon(name, { size, filled });
      if (svg) node.replaceChildren(svg);
    }
  }

  const exported = { PATHS, SVG_NS, iconSvg, icon, hydrateIcons };
  if (typeof module !== "undefined" && module.exports) module.exports = exported;
  else globalScope.VesperIcons = exported;
})(typeof window !== "undefined" ? window : globalThis);
