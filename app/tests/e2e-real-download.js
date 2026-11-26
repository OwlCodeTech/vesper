"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { DownloadTask } = require("../src/main/download/download");
const { YtDlpExecutor } = require("../src/main/download/ytdlp");

const url = process.env.STACHER_E2E_URL || "https://download.samplelib.com/mp4/sample-5s.mp4";
const binary = process.env.STACHER_YTDLP || "C:/Users/lenovo/.stacher/yt-dlp.exe";
const ffmpeg = process.env.STACHER_FFMPEG || "C:/Users/lenovo/.stacher/ffmpeg.exe";
const outputDir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-real-download-"));
const outputTemplate = path.join(outputDir, "sample.%(ext)s");

(async () => {
  const executor = new YtDlpExecutor({ binary });
  const task = new DownloadTask({
    url,
    arguments: ["--socket-timeout", "20", "--ffmpeg-location", ffmpeg, "--newline", "--progress", "--no-playlist", "--output", outputTemplate],
    executor,
  });
  const changes = [];
  task.on("change", () => changes.push({ state: task.state, percent: task.status.percent_complete }));
  await task.start();
  assert.equal(task.state, "complete", task.log.join("\n"));
  assert.ok(task.status.percent_complete === 100);
  assert.ok(changes.some((entry) => entry.state === "downloading"));
  const file = path.join(outputDir, "sample.mp4");
  assert.ok(fs.existsSync(file), file);
  const size = fs.statSync(file).size;
  assert.ok(size > 100000);
  assert.ok(task.log.some((line) => /\[download\]/.test(line)));
  console.log(JSON.stringify({ ok: true, url, file, size, states: changes.length, tail: task.log.slice(-5) }, null, 2));
})().catch((error) => { console.error(error.stack || error); process.exit(1); });
