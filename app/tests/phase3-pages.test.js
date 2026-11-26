"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const RENDERER = path.join(__dirname, "..", "src", "renderer");
const html = fs.readFileSync(path.join(RENDERER, "index.html"), "utf8");
const css = fs.readFileSync(path.join(RENDERER, "styles.css"), "utf8");

test("T3-05 library page exposes single-row toolbar, filter panel, active chips, and drawer nav", () => {
  for (const id of ["lib-filter-toggle", "lib-filter-panel", "lib-active-filters", "lib-clear-filters", "lib-more-toggle", "lib-more-panel"]) {
    assert.ok(html.includes('id="' + id + '"'), "missing library element: " + id);
  }
  const controlsJs = fs.readFileSync(path.join(RENDERER, "pages", "library-controls.js"), "utf8");
  const libraryJs = fs.readFileSync(path.join(RENDERER, "pages", "library.js"), "utf8");
  assert.ok(controlsJs.includes("renderActiveFilterChips"));
  assert.ok(controlsJs.includes("ArrowLeft") && controlsJs.includes("ArrowRight"));
  assert.ok(libraryJs.includes("oncontextmenu"));
  assert.ok(libraryJs.includes("event.shiftKey"));
});

test("T3-06 media tools page defines 3-column preview layout with playhead capture and responsive breakpoint", () => {
  for (const id of ["tool-preview-pane", "tool-preview-video", "tool-preview-audio", "tool-preview-markers", "tool-mark-start", "tool-mark-end"]) {
    assert.ok(html.includes('id="' + id + '"'), "missing tool preview element: " + id);
  }
  const toolsJs = fs.readFileSync(path.join(RENDERER, "pages", "tools.js"), "utf8");
  assert.ok(toolsJs.includes("capturePlayheadTo"));
  assert.ok(toolsJs.includes("opt-start-now"));
  assert.ok(toolsJs.includes("setToolOptionsDisabled"));
  assert.match(css, /\.tool-layout-3col/);
  assert.match(css, /@media\s*\(max-width:\s*1100px\)/);
});

test("T3-07 settings page uses left group nav with single-column layout and preserves search", () => {
  assert.ok(html.includes('id="settings-nav"'));
  for (const group of ["all", "general", "appearance", "configs", "library", "mobile", "maintenance", "about"]) {
    assert.ok(html.includes('data-settings-group="' + group + '"'), "missing settings nav group: " + group);
  }
  const settingsJs = fs.readFileSync(path.join(RENDERER, "pages", "settings.js"), "utf8");
  assert.ok(settingsJs.includes("selectSettingsGroup"));
});

test("T3-08 subscriptions page provides add modal trigger, background notice banner, and context menu", () => {
  for (const id of ["sub-add-btn", "sub-bg-banner", "sub-goto-tray", "sub-bg-dismiss"]) {
    assert.ok(html.includes('id="' + id + '"'), "missing subscriptions element: " + id);
  }
  const subJs = fs.readFileSync(path.join(RENDERER, "pages", "subscriptions.js"), "utf8");
  assert.ok(subJs.includes("sub-avatar"));
  assert.ok(subJs.includes("oncontextmenu"));
});

test("T3-09 player and log windows use shared theme tokens without inline <style> hex colors", () => {
  const playerJs = fs.readFileSync(path.join(RENDERER, "pages", "player.js"), "utf8");
  const logJs = fs.readFileSync(path.join(RENDERER, "pages", "log.js"), "utf8");
  const appJs = fs.readFileSync(path.join(RENDERER, "app.js"), "utf8");
  const themeJs = fs.readFileSync(path.join(RENDERER, "core", "theme.js"), "utf8");
  assert.equal(playerJs.includes("<style>"), false, "player.js must not inject inline <style>");
  assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(playerJs), false, "player.js must not hardcode hex colors");
  assert.match(appJs, /await window\.VesperTheme\?\.initTheme\?\.\(\);[\s\S]*playerPage\([\s\S]*logPage\(/);
  assert.match(themeJs, /addEventListener\("storage",[\s\S]*?event\.key === "ui\.theme"[\s\S]*?applyTheme\(event\.newValue\)/);
  assert.ok(logJs.includes("log-copy") && logJs.includes("log-save") && logJs.includes("log-autoscroll"));
  assert.ok(logJs.includes("log-line-error") && logJs.includes("log-line-warn"));
});
