"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const icons = require("../src/renderer/components/icon");
const ui = require("../src/renderer/components/ui");

const RENDERER = path.join(__dirname, "..", "src", "renderer");

test("components.css contains no hardcoded hex colors", () => {
  const css = fs.readFileSync(path.join(RENDERER, "styles", "components.css"), "utf8");
  const hex = css.match(/#[0-9a-fA-F]{3,8}\b/g) || [];
  assert.deepEqual(hex, []);
});

test("renderer HTML and page scripts no longer use Unicode icon glyphs", () => {
  const forbidden = /[▦☰★☆▶▤♪🖼□]/u;
  const files = [
    path.join(RENDERER, "index.html"),
    ...fs.readdirSync(path.join(RENDERER, "pages")).filter((n) => n.endsWith(".js")).map((n) => path.join(RENDERER, "pages", n)),
  ];
  for (const file of files) {
    const text = fs.readFileSync(file, "utf8");
    assert.equal(forbidden.test(text), false, "Unicode icon glyph remains in " + path.basename(file));
  }
  const html = fs.readFileSync(path.join(RENDERER, "index.html"), "utf8");
  for (const id of ["win-minimize", "win-maximize", "win-close", "dl-preview-close", "lib-grid", "lib-list"]) {
    const line = html.split("\n").find((l) => l.includes('id="' + id + '"')) || "";
    assert.match(line, /aria-label=/, id + " must declare aria-label");
    assert.match(line, /data-icon=/, id + " must use SVG data-icon");
  }
});

test("icon helper renders SVG markup and UI exports core primitives", () => {
  const svg = icons.iconSvg("download", { size: 18 });
  assert.match(svg, /^<svg /);
  assert.match(svg, /width="18"/);
  assert.match(svg, /stroke="currentColor"/);
  assert.ok(Object.keys(icons.PATHS).length >= 35);
  assert.equal(typeof ui.showToast, "function");
  assert.equal(typeof ui.openContextMenu, "function");
  assert.equal(typeof ui.createEmptyState, "function");
  assert.equal(typeof ui.createProgress, "function");
  assert.ok(fs.existsSync(path.join(RENDERER, "icons", "LICENSE")));
  assert.ok(fs.existsSync(path.join(RENDERER, "dev", "components.html")));
});
