"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { AppMenu, LANGUAGES } = require("../src/main/platform/app-menu");

function fakeMenu() {
  const state = { template: null, appMenu: null };
  return {
    buildFromTemplate: (template) => { state.template = template; return { template }; },
    setApplicationMenu: (menu) => { state.appMenu = menu; },
    state,
  };
}

test("app menu template matches original structure and actions", () => {
  const menu = new AppMenu({ Menu: fakeMenu() });
  const sent = [];
  const window = { webContents: { send: (channel, value) => sent.push({ channel, value }) } };
  const built = menu.build(window);
  const labels = built.template.map((item) => item.label);
  assert.deepEqual(labels, ["Vesper", "Edit", "Downloads", "Language", "Tools"]);

  const find = (top, label) => top.submenu.find((item) => item.label === label);
  const stacher = built.template[0];
  find(stacher, "Minimize to Tray").click();
  find(stacher, "New Subscription").click();
  find(stacher, "Import").click();
  find(stacher, "Quit Vesper").click();
  const quitItem = find(stacher, "Quit Vesper");
  assert.equal(quitItem.accelerator, "CommandOrControl+Q");

  const downloads = built.template[2];
  find(downloads, "Pause All Downloads").click();
  find(downloads, "Resume All Downloads").click();
  find(downloads, "Restart All Failed Downloads").click();
  find(downloads, "Clear All Downloads (Completed or Failed)").click();
  find(downloads, "Cancel All Downloads (In Progress)").click();

  const values = sent.map((entry) => entry.value);
  for (const expected of ["minimize", "newSubscription", "import", "quit", "pauseAllDownloads", "resumeAllDownloads", "restartAllFailed", "clearAllDownloads", "cancelAllDownloads"]) {
    assert.ok(values.includes(expected), "missing " + expected);
  }
  assert.ok(sent.every((entry) => entry.channel === "vesper:menuSelection"));
});

test("auto clear toggle flips state and emits enable/disable", () => {
  const menu = new AppMenu({ Menu: fakeMenu() });
  const sent = [];
  const window = { webContents: { send: (channel, value) => sent.push(value) } };
  const built = menu.build(window);
  const downloads = built.template[2];
  const toggle = downloads.submenu.find((item) => item.label === "Auto Clear Completed Downloads");
  assert.equal(toggle.checked, false);
  toggle.click();
  assert.equal(menu.clearFromQueueOnComplete, true);
  toggle.click();
  assert.equal(menu.clearFromQueueOnComplete, false);
  const values = sent;
  assert.ok(values.includes("enableAutoClear"));
  assert.ok(values.includes("disableAutoClear"));
});

test("language menu sends changeLanguage-<code> and radio state", () => {
  const menu = new AppMenu({ Menu: fakeMenu() });
  const sent = [];
  const window = { webContents: { send: (channel, value) => sent.push(value) } };
  const built = menu.build(window);
  const language = built.template[3];
  assert.equal(language.submenu.length, Object.keys(LANGUAGES).length);
  const chinese = language.submenu.find((item) => item.label === "Chinese");
  assert.equal(chinese.type, "radio");
  assert.equal(chinese.checked, false);
  chinese.click();
  assert.ok(sent.includes("changeLanguage-zh"));
  const english = language.submenu.find((item) => item.label === "English (default)");
  assert.equal(english.checked, true);
});

test("tools menu includes original entries", () => {
  const menu = new AppMenu({ Menu: fakeMenu() });
  const sent = [];
  const window = { webContents: { send: (channel, value) => sent.push(value) } };
  const built = menu.build(window);
  const tools = built.template[4];
  const labels = tools.submenu.map((item) => item.label);
  for (const expected of ["Open Vesper Home Directory", "Re-install yt-dlp", "Re-install Deno", "Update yt-dlp With Latest Configurations", "View Change Log (web)", "Export/Backup Subscriptions", "Import/Restore Subscriptions", "Manually install ffmpeg (web)"]) {
    assert.ok(labels.includes(expected), "missing " + expected);
  }
  tools.submenu.find((item) => item.label === "Open Vesper Home Directory").click();
  tools.submenu.find((item) => item.label === "Re-install yt-dlp").click();
  tools.submenu.find((item) => item.label === "Open Vesper Homepage (web)").click();
  const values = sent;
  assert.ok(values.includes("openHomeDirectory"));
  assert.ok(values.includes("reinstallYtdlp"));
  assert.ok(values.includes("openHomepage"));
});
