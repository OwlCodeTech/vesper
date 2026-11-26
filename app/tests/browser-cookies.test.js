"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const {
  parseBrowserCookieSpec,
  formatBrowserCookieSpec,
  prepareBrowserCookieArgs,
} = require("../src/main/download/browser-cookies");
const { YtDlpExecutor, NoCookiesError } = require("../src/main/download/ytdlp");
const { YtDlpMetadataService } = require("../src/main/download/ytdlp-service");

function makeFakeChromeData(rootDir, profiles = ["Default"]) {
  const userDataDir = path.join(rootDir, "Google", "Chrome", "User Data");
  fs.mkdirSync(userDataDir, { recursive: true });
  fs.writeFileSync(path.join(userDataDir, "Local State"), JSON.stringify({ os_crypt: { encrypted_key: "stub" } }));
  for (const profile of profiles) {
    const networkDir = path.join(userDataDir, profile, "Network");
    fs.mkdirSync(networkDir, { recursive: true });
    fs.writeFileSync(path.join(networkDir, "Cookies"), "sqlite-cookie-stub-" + profile);
    fs.writeFileSync(path.join(networkDir, "Cookies-journal"), "");
    fs.writeFileSync(path.join(userDataDir, profile, "History"), "unrelated-history");
    fs.writeFileSync(path.join(userDataDir, profile, "Login Data"), "unrelated-logins");
  }
  return userDataDir;
}

function fakeChild(lines = [], code = 0, emitError = null) {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = () => {};
  setImmediate(() => {
    if (emitError) {
      child.emit("error", emitError);
      return;
    }
    for (const line of lines) child.stdout.emit("data", Buffer.from(line + "\n"));
    child.emit("close", code, null);
  });
  return child;
}

test("parseBrowserCookieSpec and formatBrowserCookieSpec handle keyring, profile, and container", () => {
  const parsed = parseBrowserCookieSpec("Chrome+dpapi:Profile 1::work");
  assert.deepEqual(parsed, { browser: "chrome", keyring: "dpapi", profile: "Profile 1", container: "work" });
  assert.equal(formatBrowserCookieSpec(parsed), "chrome+dpapi:Profile 1::work");
  assert.deepEqual(parseBrowserCookieSpec("Chrome"), { browser: "chrome", keyring: "", profile: "", container: "" });
  assert.equal(parseBrowserCookieSpec("   "), null);
});

test("prepareBrowserCookieArgs mirrors only Local State and Cookies* and cleans up cleanly", () => {
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "vesper-cookie-test-"));
  const tempRoot = path.join(sandbox, "tmp");
  fs.mkdirSync(tempRoot, { recursive: true });
  try {
    makeFakeChromeData(sandbox, ["Default", "Profile 1"]);
    const prepared = prepareBrowserCookieArgs(
      ["--cookies-from-browser", "Chrome", "--no-playlist"],
      { platform: "win32", localAppData: sandbox, tempRoot },
    );
    assert.equal(prepared.mirrored, true);
    assert.equal(prepared.tempDirs.length, 1);
    const tempDir = prepared.tempDirs[0];
    const mirroredProfile = path.join(tempDir, "Default");
    assert.equal(prepared.args[0], "--cookies-from-browser");
    assert.equal(prepared.args[1], "chrome:" + mirroredProfile);
    assert.equal(fs.existsSync(path.join(tempDir, "Local State")), true);
    assert.equal(fs.existsSync(path.join(mirroredProfile, "Network", "Cookies")), true);
    assert.equal(fs.existsSync(path.join(mirroredProfile, "Network", "Cookies-journal")), true);
    assert.equal(fs.existsSync(path.join(mirroredProfile, "History")), false);
    assert.equal(fs.existsSync(path.join(mirroredProfile, "Login Data")), false);

    prepared.cleanup();
    assert.equal(fs.existsSync(tempDir), false);
    prepared.cleanup();
  } finally {
    fs.rmSync(sandbox, { recursive: true, force: true });
  }
});

test("prepareBrowserCookieArgs supports --cookies-from-browser=spec and explicit profile names", () => {
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "vesper-cookie-eq-"));
  const tempRoot = path.join(sandbox, "tmp");
  fs.mkdirSync(tempRoot, { recursive: true });
  try {
    makeFakeChromeData(sandbox, ["Default", "Profile 2"]);
    const prepared = prepareBrowserCookieArgs(
      ["--cookies-from-browser=chrome:Profile 2"],
      { platform: "win32", localAppData: sandbox, tempRoot },
    );
    try {
      assert.equal(prepared.mirrored, true);
      const expectedProfile = path.join(prepared.tempDirs[0], "Profile 2");
      assert.equal(prepared.args[0], "--cookies-from-browser=chrome:" + expectedProfile);
      assert.equal(fs.existsSync(path.join(expectedProfile, "Network", "Cookies")), true);
    } finally {
      prepared.cleanup();
    }
  } finally {
    fs.rmSync(sandbox, { recursive: true, force: true });
  }
});

test("prepareBrowserCookieArgs ignores explicit paths, non-chromium browsers, non-win32, and unsafe profile names", () => {
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "vesper-cookie-skip-"));
  const tempRoot = path.join(sandbox, "tmp");
  fs.mkdirSync(tempRoot, { recursive: true });
  try {
    makeFakeChromeData(sandbox, ["Default"]);
    const cases = [
      [["--cookies-from-browser", "chrome:C:\\custom\\profile"], { platform: "win32", localAppData: sandbox, tempRoot }],
      [["--cookies-from-browser", "firefox"], { platform: "win32", localAppData: sandbox, tempRoot }],
      [["--cookies-from-browser", "chrome"], { platform: "linux", localAppData: sandbox, tempRoot }],
      [["--cookies-from-browser", "chrome:..\\evil"], { platform: "win32", localAppData: sandbox, tempRoot }],
    ];
    for (const [args, opts] of cases) {
      const prepared = prepareBrowserCookieArgs(args, opts);
      assert.equal(prepared.mirrored, false);
      assert.deepEqual(prepared.args, args);
      assert.equal(prepared.tempDirs.length, 0);
    }
  } finally {
    fs.rmSync(sandbox, { recursive: true, force: true });
  }
});

test("prepareBrowserCookieArgs cleans up partial temp dir on copy failure and falls back to next readable profile", () => {
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "vesper-cookie-err-"));
  const tempRoot = path.join(sandbox, "tmp");
  fs.mkdirSync(tempRoot, { recursive: true });
  try {
    makeFakeChromeData(sandbox, ["Default", "Profile 1"]);
    const lockedDefault = path.join(sandbox, "Google", "Chrome", "User Data", "Default", "Network", "Cookies");
    const prepared = prepareBrowserCookieArgs(
      ["--cookies-from-browser", "chrome"],
      {
        platform: "win32",
        localAppData: sandbox,
        tempRoot,
        copyFile: (src, dst) => {
          if (src === lockedDefault) {
            const err = new Error("EBUSY");
            err.code = "EBUSY";
            throw err;
          }
          fs.copyFileSync(src, dst);
        },
      },
    );
    try {
      assert.equal(prepared.mirrored, true);
      assert.ok(prepared.args[1].endsWith(path.sep + "Profile 1"));
      assert.equal(fs.readdirSync(tempRoot).length, 1);
    } finally {
      prepared.cleanup();
    }
    assert.equal(fs.readdirSync(tempRoot).length, 0);
  } finally {
    fs.rmSync(sandbox, { recursive: true, force: true });
  }
});

test("YtDlpExecutor mirrors cookies without logging temp path, strips API token, and cleans up after close or error", async () => {
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "vesper-cookie-exec-"));
  const tempRoot = path.join(sandbox, "tmp");
  fs.mkdirSync(tempRoot, { recursive: true });
  const prevToken = process.env.VESPER_AGENT_API_TOKEN;
  process.env.VESPER_AGENT_API_TOKEN = "secret-agent-token-for-test-only";
  try {
    makeFakeChromeData(sandbox, ["Default"]);
    let spawnedArgs = null;
    let spawnedEnv = null;
    const logs = [];
    const executor = new YtDlpExecutor({
      prepareCookieArgs: (args) => prepareBrowserCookieArgs(args, { platform: "win32", localAppData: sandbox, tempRoot }),
      spawn: (_binary, args, opts) => {
        spawnedArgs = args;
        spawnedEnv = opts.env;
        assert.equal(fs.readdirSync(tempRoot).length, 1);
        return fakeChild(["[final] D:/out/demo.mp4"], 0);
      },
    });
    const task = {
      url: "https://www.youtube.com/watch?v=444Eu_smx-U",
      arguments: ["--cookies-from-browser", "Chrome"],
      state: "downloading",
      metadata: { id: "1", title: "", filename: "" },
      status: { percent_complete: 0, speed: "~", eta: "~", total: "~", download_count: 0 },
      playlistItems: [],
      appendLog: (line) => logs.push(line),
    };
    await executor.start(task).done;
    assert.equal(fs.readdirSync(tempRoot).length, 0);
    assert.equal(spawnedEnv.VESPER_AGENT_API_TOKEN, undefined);
    const cookieIndex = spawnedArgs.indexOf("--cookies-from-browser");
    assert.ok(cookieIndex >= 0);
    assert.ok(spawnedArgs[cookieIndex + 1].startsWith("chrome:" + tempRoot));
    assert.equal(logs.some((line) => line.includes(tempRoot)), false);
    assert.equal(logs.some((line) => line.includes("--cookies-from-browser Chrome")), true);

    const failingExecutor = new YtDlpExecutor({
      prepareCookieArgs: (args) => prepareBrowserCookieArgs(args, { platform: "win32", localAppData: sandbox, tempRoot }),
      spawn: () => fakeChild([], 1, new Error("spawn failed")),
    });
    await assert.rejects(() => failingExecutor.start(task).done, /spawn failed/);
    assert.equal(fs.readdirSync(tempRoot).length, 0);
  } finally {
    if (prevToken === undefined) delete process.env.VESPER_AGENT_API_TOKEN;
    else process.env.VESPER_AGENT_API_TOKEN = prevToken;
    fs.rmSync(sandbox, { recursive: true, force: true });
  }
});

test("YtDlpMetadataService mirrors cookies, strips API token, and cleans up after close or spawn throw", async () => {
  const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), "vesper-cookie-meta-"));
  const tempRoot = path.join(sandbox, "tmp");
  fs.mkdirSync(tempRoot, { recursive: true });
  const prevToken = process.env.VESPER_AGENT_API_TOKEN;
  process.env.VESPER_AGENT_API_TOKEN = "secret-agent-token-for-test-only";
  try {
    makeFakeChromeData(sandbox, ["Default"]);
    let capturedArgs = null;
    let capturedEnv = null;
    const service = new YtDlpMetadataService({
      prepareCookieArgs: (args) => prepareBrowserCookieArgs(args, { platform: "win32", localAppData: sandbox, tempRoot }),
      spawn: (_binary, args, opts) => {
        capturedArgs = args;
        capturedEnv = opts.env;
        assert.equal(fs.readdirSync(tempRoot).length, 1);
        return fakeChild(['{"title":"Demo","duration":10}'], 0);
      },
    });
    const info = await service.getMediaInfo("https://www.youtube.com/watch?v=444Eu_smx-U", ["--cookies-from-browser", "Chrome"]);
    assert.equal(info.title, "Demo");
    assert.equal(capturedEnv.VESPER_AGENT_API_TOKEN, undefined);
    assert.ok(capturedArgs[capturedArgs.indexOf("--cookies-from-browser") + 1].startsWith("chrome:" + tempRoot));
    assert.equal(fs.readdirSync(tempRoot).length, 0);

    const throwingService = new YtDlpMetadataService({
      prepareCookieArgs: (args) => prepareBrowserCookieArgs(args, { platform: "win32", localAppData: sandbox, tempRoot }),
      spawn: () => { throw new Error("boom"); },
    });
    await assert.rejects(() => throwingService.execute(["--cookies-from-browser", "Chrome"]), /boom/);
    assert.equal(fs.readdirSync(tempRoot).length, 0);
  } finally {
    if (prevToken === undefined) delete process.env.VESPER_AGENT_API_TOKEN;
    else process.env.VESPER_AGENT_API_TOKEN = prevToken;
    fs.rmSync(sandbox, { recursive: true, force: true });
  }
});

test("YtDlpExecutor classifies Chrome cookie database lock errors as NoCookiesError with LOGIN_REQUIRED", () => {
  const executor = new YtDlpExecutor({ spawn: () => fakeChild() });
  const error = executor.classifyError("ERROR: Could not copy Chrome cookie database.", { metadata: { id: "1" } }, 1);
  assert.ok(error instanceof NoCookiesError);
  assert.equal(error.errorCode, "LOGIN_REQUIRED");
});
