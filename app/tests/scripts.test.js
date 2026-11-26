"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { DownloadTask } = require("../src/main/download/download");

function executor(calls, options = {}) {
  return {
    runCustom: async (program, args) => { calls.push([program, ...args]); },
    start: async (task) => ({
      done: options.fail ? Promise.resolve({ metadata: { title: options.title || "Video Title", filename: options.filename || "/downloads/video.mp4" }, status: { percent_complete: 100 }, error: new Error("download exploded") }) : Promise.resolve({ metadata: { title: options.title || "Video Title", filename: options.filename || "/downloads/video.mp4" }, status: { percent_complete: 100 } }),
      kill: () => {},
    }),
  };
}

test("pre-script receives URL and program/arguments without splitting on spaces", async () => {
  const calls = [];
  const task = new DownloadTask({ url: "https://example.com/a b", prescript: ["My Program", "--url", "value=$url"], executor: executor(calls) });
  await task.start();
  assert.equal(task.state, "complete");
  assert.deepEqual(calls[0], ["My Program", "--url", "value=https://example.com/a b"]);
});

test("post-script receives title, filename, output directory and error", async () => {
  const calls = [];
  const task = new DownloadTask({ url: "https://example.com/v", postscript: ["post", "$title", "$filename", "$output_directory", "$error"], executor: executor(calls, { fail: true }) });
  await task.start().catch(() => {});
  assert.equal(task.state, "error");
  assert.equal(calls[0][0], "post");
  assert.equal(calls[0][1], "Video Title");
  assert.match(calls[0][2], /video\.mp4$/);
  assert.match(calls[0][3], /downloads/);
  assert.match(calls[0][4], /exploded/);
});


test("release verifier includes a real packaged runtime smoke gate", () => {
  const fs2 = require("fs");
  const path2 = require("path");
  const root = path2.join(__dirname, "..", "..");
  const verifier = fs2.readFileSync(path2.join(root, "tools", "verify-release.js"), "utf8");
  const smoke = fs2.readFileSync(path2.join(root, "tools", "verify-packaged-smoke.js"), "utf8");
  assert.match(verifier, /packaged-runtime-smoke/);
  assert.match(verifier, /reports"?,? "packaged-smoke\.json"/);
  assert.match(verifier, /JSON\.parse\(fs\.readFileSync\(reportPath/);
  assert.match(smoke, /dist", "win-unpacked", "Vesper\.exe"/);
  assert.match(smoke, /getAllLibrarySettings/);
  assert.match(smoke, /saveLibrarySetting/);
  assert.match(smoke, /database-created/);
  assert.match(smoke, /terminateTree\(child\.pid\)/);
});

test("packaged smoke includes the mobile queue UI and server", () => {
  const fs2 = require("fs");
  const path2 = require("path");
  const smoke = fs2.readFileSync(path2.join(__dirname, "..", "..", "tools", "verify-packaged-smoke.js"), "utf8");
  assert.match(smoke, /mobile-server-and-queue-ui/);
  assert.match(smoke, /playerQueueBar/);
  assert.match(smoke, /start_server/);
  assert.match(smoke, /stop_server/);
  assert.ok(smoke.includes("typeof started.data === 'number'"));
});


