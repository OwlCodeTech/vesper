"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { once } = require("node:events");
const { createServer } = require("node:http");
const { test, expect, _electron } = require("@playwright/test");

const views = ["downloads", "tools", "library", "subscriptions", "settings"];

async function openView(page, view) {
  await page.locator(`button[data-view="${view}"]`).click();
  await expect(page.locator(".view.active")).toHaveAttribute("id", view);
  await expect(page.locator(`#${view}`)).toBeVisible();
}

function luminance(rgb) {
  const channels = rgb.match(/\d+/g).slice(0, 3).map((channel) => {
    const srgb = Number(channel) / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

test("opens every main view and renders simulated download progress", async ({}, testInfo) => {
  test.setTimeout(60000);
  const appRoot = path.resolve(__dirname, "../..");
  const dataDir = testInfo.outputPath("data");
  fs.mkdirSync(dataDir, { recursive: true });
  const releaseRequests = [];
  const releaseServer = createServer((request, response) => {
    releaseRequests.push(request.url);
    response.end(JSON.stringify({ version: "9.0.0", downloadUrl: "./download" }));
  });
  releaseServer.listen(0, "127.0.0.1");
  await once(releaseServer, "listening");
  let app;
  try {
    app = await _electron.launch({
      executablePath: require("electron"),
      args: [appRoot],
      cwd: appRoot,
      env: { ...process.env, VESPER_DATA: dataDir },
    });
    const page = await app.firstWindow();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(message.text());
    });
    await page.waitForFunction(() => Boolean(
      globalThis.document.querySelector('[data-view="tools"]').onclick
    ));
    await app.evaluate(({ shell }) => {
      globalThis.smokeExternalUrls = [];
      shell.openExternal = async (url) => { globalThis.smokeExternalUrls.push(url); };
    });

    for (const view of views) {
      await openView(page, view);
      await page.screenshot({ path: testInfo.outputPath(`light-${view}.png`), animations: "disabled" });
    }

    await page.locator('#settings-nav [data-settings-group="about"]').click();
    const updateButton = page.locator("#set-update-check");
    const releaseOrigin = `http://127.0.0.1:${releaseServer.address().port}`;
    await expect(updateButton).toHaveText("未配置更新地址");
    await expect(updateButton).toBeDisabled();
    await page.locator("#set-update-source").fill(releaseOrigin + "/release.json");
    await page.locator("#set-update-save").click();
    await expect(updateButton).toBeEnabled();
    expect(releaseRequests).toEqual([]);
    await updateButton.click();
    await expect(page.locator("#set-update-status")).toHaveText("发现新版本 9.0.0");
    await expect(page.locator("#set-update-download")).toBeVisible();
    await page.locator("#set-update-download").click();
    const externalUrls = () => app.evaluate(() => globalThis.smokeExternalUrls);
    await expect.poll(externalUrls).toContain(releaseOrigin + "/download");
    expect(releaseRequests).toEqual(["/release.json"]);

    await openView(page, "tools");
    const sampleName = "sample-5s.webm";
    const sample = path.join(dataDir, sampleName);
    fs.copyFileSync(path.join(appRoot, "..", "test-media", sampleName), sample);
    await page.evaluate(() => {
      const document = globalThis.document;
      const input = document.createElement("input");
      input.id = "smoke-file-input";
      input.type = "file";
      input.hidden = true;
      document.body.appendChild(input);
    });
    await page.locator("#smoke-file-input").setInputFiles(sample);
    await page.evaluate(() => {
      const document = globalThis.document;
      const input = document.getElementById("smoke-file-input");
      const data = new globalThis.DataTransfer();
      data.items.add(input.files[0]);
      document.getElementById("tool-preview-pane").dispatchEvent(new globalThis.DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }));
      input.remove();
    });
    await expect(page.locator("#tool-file")).toHaveText(sample);
    await expect(page.locator("#tool-preview-video")).toBeVisible();
    await expect.poll(() => page.locator("#tool-preview-video").evaluate((video) => video.readyState)).toBeGreaterThan(0);

    await openView(page, "library");
    await page.locator("#lib-filter-toggle").click();
    await page.locator("#lib-type").selectOption("video");
    await expect(page.locator("#lib-active-filters")).toBeVisible();
    await page.locator("#lib-clear-filters").click();
    await expect(page.locator("#lib-active-filters")).toBeHidden();

    await openView(page, "downloads");
    const percentages = await page.evaluate(async () => {
      const list = globalThis.document.querySelector("#download-list");
      const widths = new Set();
      const sample = () => {
        const progress = list.querySelector(".dl-card .progress > div");
        if (progress) widths.add(Number.parseFloat(progress.style.width));
      };
      const observer = new globalThis.MutationObserver(sample);
      observer.observe(list, { subtree: true, childList: true, attributes: true, attributeFilter: ["style"] });
      try {
        await globalThis.API.simulateDownload("single");
        const expiresAt = Date.now() + 5000;
        while (!widths.has(100) && Date.now() < expiresAt) {
          await new Promise((resolve) => setTimeout(resolve, 20));
        }
        return [...widths];
      } finally {
        observer.disconnect();
      }
    });

    const card = page.locator(".dl-card").filter({ hasText: "Simulated Item 1" });
    await expect(card).toBeVisible();
    expect(percentages.some((value) => value > 0 && value < 100)).toBe(true);
    expect(percentages).toContain(100);
    await page.screenshot({ path: testInfo.outputPath("downloads-complete.png"), animations: "disabled" });

    const logId = await card.getAttribute("data-id");
    const openLog = app.waitForEvent("window");
    await page.evaluate((id) => globalThis.API.openLog(id), logId);
    const logWindow = await openLog;
    await expect(logWindow.locator("#log-root")).toBeVisible();
    const media = await page.evaluate((file) => globalThis.API.importFileToLibrary("default-configuration", file, true), sample);
    const openPlayer = app.waitForEvent("window");
    await page.evaluate((hash) => globalThis.API.openPlayer({ hash }), media.hash);
    const playerWindow = await openPlayer;
    await expect(playerWindow.locator("#player-root")).toBeVisible();
    await expect.poll(() => playerWindow.locator("#player-stage video").evaluate((video) => video.readyState)).toBeGreaterThan(0);

    await openView(page, "settings");
    await page.locator('#settings-nav [data-settings-group="appearance"]').click();
    for (const theme of ["light", "dark"]) {
      await page.locator("#set-theme").selectOption(theme);
      for (const window of [page, logWindow, playerWindow]) {
        await expect(window.locator("html")).toHaveAttribute("data-theme", theme);
      }
      const colors = await page.locator("body").evaluate((body) => {
        const styles = globalThis.getComputedStyle(body);
        return [styles.color, styles.backgroundColor];
      });
      const [dark, light] = colors.map(luminance).sort((left, right) => left - right);
      expect((light + 0.05) / (dark + 0.05)).toBeGreaterThanOrEqual(4.5);
    }
    await logWindow.screenshot({ path: testInfo.outputPath("dark-log.png") });
    await playerWindow.screenshot({ path: testInfo.outputPath("dark-player.png") });
    await logWindow.close();
    await playerWindow.close();
    await page.locator('#settings-nav [data-settings-group="all"]').click();
    for (const view of views) {
      await openView(page, view);
      await page.screenshot({ path: testInfo.outputPath(`dark-${view}.png`), animations: "disabled" });
    }

    await openView(page, "tools");
    const mainWindow = await app.browserWindow(page);
    for (const [width, height] of [[900, 600], [1180, 760], [1920, 1080]]) {
      await mainWindow.evaluate((window, [width, height]) => window.setSize(width, height), [width, height]);
      await expect.poll(async () => {
        const [actualWidth, actualHeight] = await mainWindow.evaluate((window) => window.getSize());
        return Math.max(Math.abs(actualWidth - width), Math.abs(actualHeight - height));
      }).toBeLessThanOrEqual(4);
      await page.screenshot({ path: testInfo.outputPath(`tools-${width}x${height}.png`), animations: "disabled" });
    }
    for (const zoom of [1.25, 1.5, 2]) {
      await mainWindow.evaluate((window, factor) => window.webContents.setZoomFactor(factor), zoom);
      await expect.poll(() => mainWindow.evaluate((window) => window.webContents.getZoomFactor())).toBeCloseTo(zoom);
      await page.screenshot({ path: testInfo.outputPath(`tools-zoom-${zoom * 100}.png`), animations: "disabled" });
    }
    const appUrl = page.url();
    const guardedUrl = "https://example.invalid/vesper-smoke";
    await page.evaluate((url) => {
      const link = globalThis.document.createElement("a");
      link.href = url;
      link.click();
      globalThis.open(url);
    }, guardedUrl);
    await expect.poll(async () => (await externalUrls()).filter((url) => url === guardedUrl)).toHaveLength(2);
    expect(page.url()).toBe(appUrl);
    expect(app.windows()).toHaveLength(1);
    expect(errors).toEqual([]);
  } finally {
    releaseServer.close();
    await app?.close();
  }
});
