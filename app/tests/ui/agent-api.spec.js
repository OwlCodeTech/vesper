"use strict";

const { execFile } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const fs = require("node:fs");
const { once } = require("node:events");
const { createServer } = require("node:net");
const path = require("node:path");
const { promisify } = require("node:util");
const { test, expect, _electron } = require("@playwright/test");

const runFile = promisify(execFile);

test("Agent CLI downloads through the desktop queue and can find the imported file", async ({}, testInfo) => {
  test.setTimeout(45_000);
  const appRoot = path.resolve(__dirname, "../..");
  const dataDir = testInfo.outputPath("data");
  const output = path.join(dataDir, "Agent 测试视频.webm");
  const fixture = path.join(appRoot, "..", "test-media", "sample-5s.webm");
  fs.mkdirSync(dataDir, { recursive: true });
  const socket = createServer();
  socket.listen(0, "127.0.0.1");
  await once(socket, "listening");
  const port = socket.address().port;
  socket.close();
  await once(socket, "close");
  const env = {
    ...process.env,
    VESPER_DATA: dataDir,
    VESPER_AGENT_API_PORT: String(port),
    VESPER_AGENT_API_TOKEN: randomBytes(32).toString("hex"),
  };
  const app = await _electron.launch({ executablePath: require("electron"), args: [appRoot], cwd: appRoot, env });
  const cli = async (...args) => {
    const { stdout } = await runFile(process.execPath, [path.join(appRoot, "src/cli/vesper-agent.js"), ...args], {
      env, windowsHide: true, timeout: 18_000, encoding: "utf8",
    });
    return JSON.parse(stdout).data;
  };
  try {
    const page = await app.firstWindow();
    await page.waitForFunction(() => Boolean(globalThis.document.querySelector('[data-view="tools"]').onclick));
    await page.locator('button[data-view="downloads"]').click();
    await expect(page.locator("#downloads")).toBeVisible();
    await app.evaluate(({ app }, { fixture, output }) => {
      const requireFromApp = globalThis.process.getBuiltinModule("node:module").createRequire(app.getAppPath() + "/package.json");
      const fileSystem = requireFromApp("node:fs");
      const { queue } = requireFromApp("./src/main/index.js");
      queue.setTaskDefaults({
        executor: {
          start(task) {
            task.metadata.title = "Agent 测试视频";
            task.status.percent_complete = 45;
            task.emitProgress();
            const done = new Promise((resolve) => globalThis.setTimeout(() => {
              fileSystem.copyFileSync(fixture, output);
              resolve({ metadata: { filename: output } });
            }, 1000));
            return { done };
          },
        },
      });
    }, { fixture, output });

    expect(await cli("health")).toEqual({ name: "Vesper", apiVersion: "v1" });
    const submitted = await cli("submit", "https://youtu.be/FA0AoBO02uU?list=PLexample");
    const completed = await cli("wait", submitted.id, "--timeout-seconds", "15");
    expect(completed).toMatchObject({ id: submitted.id, state: "complete", percent: 100, filePath: output });
    expect(await cli("status", submitted.id)).toEqual(completed);
    expect(await cli("list")).toEqual([completed]);
    const card = page.locator(`.dl-card[data-id="${submitted.id}"]`);
    await expect(card).toContainText("Agent 测试视频");
    const fileUrl = "file://" + output.split(path.sep).join("/");
    await expect.poll(() => page.evaluate((url) => globalThis.API.getLibraryUrls([url]), fileUrl)).toContain(fileUrl);
    expect(fs.statSync(output).size).toBe(fs.statSync(fixture).size);
  } finally {
    await app.close();
  }
});
