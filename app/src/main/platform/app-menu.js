"use strict";

const LANGUAGES = {
  "English (default)": "en",
  Spanish: "es",
  French: "fr",
  Chinese: "zh",
  German: "de",
  Hindi: "hi",
  Indonesian: "id",
  Italian: "it",
  Japanese: "ja",
  Korean: "ko",
  Portuguese: "pt",
  Russian: "ru",
  Ukrainian: "uk",
  Thai: "th",
};

class AppMenu {
  constructor(options = {}) {
    this.Menu = options.Menu;
    this.currentLanguage = options.currentLanguage || "en";
    this.clearFromQueueOnComplete = false;
    this.template = null;
  }

  build(window) {
    // 保留 vesper:menuSelection 通道名，兼容既有测试和旧版 preload 契约。
    const send = (value) => window.webContents.send("vesper:menuSelection", value);
    const languageMenu = Object.keys(LANGUAGES).map((label) => ({
      label,
      type: "radio",
      checked: this.currentLanguage === LANGUAGES[label],
      click: () => {
        this.currentLanguage = LANGUAGES[label];
        send("changeLanguage-" + this.currentLanguage);
      },
    }));
    const template = [
      {
        label: "Vesper",
        submenu: [
          { label: "Minimize to Tray", click: () => send("minimize") },
          { type: "separator" },
          { label: "New Subscription", click: () => send("newSubscription") },
          { label: "Import", click: () => send("import") },
          { type: "separator" },
          { label: "Quit Vesper", click: () => send("quit"), accelerator: "CommandOrControl+Q" },
        ],
      },
      { label: "Edit", submenu: [] },
      {
        label: "Downloads",
        submenu: [
          { label: "Pause All Downloads", click: () => send("pauseAllDownloads") },
          { label: "Resume All Downloads", click: () => send("resumeAllDownloads") },
          { label: "Restart All Failed Downloads", click: () => send("restartAllFailed") },
          { type: "separator" },
          {
            label: "Auto Clear Completed Downloads",
            checked: this.clearFromQueueOnComplete,
            type: "checkbox",
            click: () => {
              this.clearFromQueueOnComplete = !this.clearFromQueueOnComplete;
              send(this.clearFromQueueOnComplete ? "enableAutoClear" : "disableAutoClear");
            },
          },
          { type: "separator" },
          { label: "Clear All Downloads (Completed or Failed)", click: () => send("clearAllDownloads") },
          { label: "Cancel All Downloads (In Progress)", click: () => send("cancelAllDownloads") },
        ],
      },
      { label: "Language", submenu: languageMenu },
      {
        label: "Tools",
        submenu: [
          { label: "Open Vesper Home Directory", click: () => send("openHomeDirectory") },
          { label: "Re-install yt-dlp", click: () => send("reinstallYtdlp") },
          { label: "Re-install Deno", click: () => send("reinstallDeno") },
          { label: "Update yt-dlp With Latest Configurations", click: () => send("updateYtdlp") },
          { type: "separator" },
          { label: "View Change Log (web)", click: () => send("openChangeLog") },
          { type: "separator" },
          { label: "Export/Backup Subscriptions", click: () => send("exportSubscriptions") },
          { label: "Import/Restore Subscriptions", click: () => send("importSubscriptions") },
          { type: "separator" },
          { type: "separator" },
          { label: "About Vesper", click: () => send("aboutVesper") },
          { label: "Open Vesper Homepage (web)", click: () => send("openHomepage") },
          { label: "Manually install ffmpeg (web)", click: () => send("installFfmpeg") },
        ],
      },
    ];
    this.template = template;
    const menu = this.Menu.buildFromTemplate(template);
    this.Menu.setApplicationMenu(menu);
    return menu;
  }
}

module.exports = { AppMenu, LANGUAGES };
