"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const theme = require("../src/renderer/core/theme");

const RENDERER = path.join(__dirname, "..", "src", "renderer");

test("styles.css has zero hardcoded hex colors outside tokens.css", () => {
  const tokens = fs.readFileSync(path.join(RENDERER, "styles", "tokens.css"), "utf8");
  assert.match(tokens, /:root\[data-theme="light"\]/);
  assert.match(tokens, /:root\[data-theme="dark"\]/);
  const styles = fs.readFileSync(path.join(RENDERER, "styles.css"), "utf8");
  const hexMatches = styles.match(/#[0-9a-fA-F]{3,8}\b/g) || [];
  assert.deepEqual(hexMatches, [], "styles.css must not contain hardcoded hex colors: " + hexMatches.join(", "));
});

test("theme resolver handles light, dark, system and legacy upgrade detection", () => {
  assert.equal(theme.resolveTheme("light", true), "light");
  assert.equal(theme.resolveTheme("dark", false), "dark");
  assert.equal(theme.resolveTheme("system", true), "dark");
  assert.equal(theme.resolveTheme("system", false), "light");
  assert.equal(theme.resolveTheme("invalid", true), "light");
  assert.equal(theme.isUpgradeFromDarkOnly((k) => (k === "vesper-last-view" ? "downloads" : null)), true);
  assert.equal(theme.isUpgradeFromDarkOnly(() => null), false);
});

test("index.html loads tokens.css and external theme-boot.js before styles.css", () => {
  const html = fs.readFileSync(path.join(RENDERER, "index.html"), "utf8");
  const tokensIdx = html.indexOf('./styles/tokens.css');
  const stylesIdx = html.indexOf('./styles.css');
  const bootIdx = html.indexOf('./core/theme-boot.js');
  assert.ok(tokensIdx > 0 && stylesIdx > tokensIdx, "tokens.css should load before styles.css");
  assert.ok(bootIdx > 0 && bootIdx < html.indexOf("</head>"), "theme-boot.js should run synchronously in <head>");
});
