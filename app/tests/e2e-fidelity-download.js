"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DownloadTask } = require("../src/main/download/download");
const { YtDlpExecutor, PROGRESS_TEMPLATE } = require("../src/main/download/ytdlp");
const { buildArgs } = require("../src/main/download/args");
const { clone, DEFAULT_CONFIG } = require("../src/main/config/config");

const binary = process.env.STACHER_YTDLP || "C:/Users/lenovo/.stacher/yt-dlp.exe";
const url = "https://download.samplelib.com/mp4/sample-5s.mp4";

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-fidelity-"));
  const config = clone(DEFAULT_CONFIG);
  config.General.output.value = dir;
  const built = buildArgs(config);
  const executor = new YtDlpExecutor({ binary });
  const task = new DownloadTask({ url, arguments: [...built.args, "--socket-timeout", "30", "--newline", "--no-playlist"], executor });
  const states = [];
  task.on("change", () => states.push({ state: task.state, pct: task.status.percent_complete }));
  await task.start();

  const files = fs.readdirSync(dir).map((f) => ({ name: f, bytes: fs.statSync(path.join(dir, f)).size }));
  const mp4 = files.find((f) => f.name.toLowerCase().endsWith(".mp4"));
  const stacherLines = task.log.filter((l) => l.startsWith("[stacher]"));
  const report = {
    ok: task.state === "complete" && Boolean(mp4) && mp4.bytes > 100000 && stacherLines.length > 0,
    url,
    stateMachine: {
      transitions: [...new Set(states.map((s) => s.state))],
      finalPercent: task.status.percent_complete,
      downloadCount: task.status.download_count,
    },
    subprocessArgs: {
      includesTemplateFlag: false,
      expectedTemplate: PROGRESS_TEMPLATE.slice(0, 60) + "...",
      argCount: built.args.length,
      hasFormat: built.args.includes("--format"),
      hasOutput: built.args.includes("--output"),
      hasRetries: built.args.includes("--retries"),
    },
    artifacts: files,
    progressProtocol: {
      lineCount: stacherLines.length,
      sample: stacherLines[stacherLines.length - 1],
      fields: stacherLines.length ? stacherLines[stacherLines.length - 1].replace("[stacher]", "").trim().split(",").length : 0,
    },
    dbWrites: "skipped: task started without library persistence hook in this isolated fixture",
  };
  fs.writeFileSync("F:/Stacher-Reverse-Project/reports/fidelity-real-download.json", JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.ok ? 0 : 1);
})().catch((e) => { console.error(e.stack || e); process.exit(1); });
