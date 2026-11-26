"use strict";
const fs = require("fs");
const path = require("path");
const os = require("os");
const root = "F:/Stacher-Reverse-Project";
const toolsDir = "C:/Users/lenovo/.stacher";
process.env.PATH = toolsDir + path.delimiter + process.env.PATH;
process.env.STACHER_FFMPEG = path.join(toolsDir, "ffmpeg.exe");
process.env.STACHER_FFPROBE = path.join(toolsDir, "ffprobe.exe");

const { VesperDatabase } = require("../src/main/library/database");
const { LibraryRepository } = require("../src/main/library/library-repository");
const { FFmpegManager, FFmpegCommand } = require("../src/main/media/ffmpeg");
const { FfmpegTools } = require("../src/main/media/ffmpeg-tools");
const { probeMedia } = require("../src/main/media/media-tools");

(async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-ffmpeg-tools-"));
  const media = path.join(dataDir, "clip.mp4");
  fs.copyFileSync(path.join(root, "test-media", "sample-5s.mp4"), media);
  const db = new VesperDatabase({ dir: path.join(dataDir, "storage") });
  const library = new LibraryRepository(db);
  const ffmpeg = new FFmpegManager({ binary: process.env.STACHER_FFMPEG });
  const tools = new FfmpegTools({ ffmpeg, FFmpegCommand, FFmpegManager, database: db, library });
  const events = [];
  const sender = { send: (channel, payload) => { if (channel === "ffmpeg:progress") events.push(payload); } };
  const item = { hash: "ffmpeg-tools", filename: media, duration: 6 };

  const mp4 = await tools.convert(sender, { ...item }, { outputFormat: "mp4", audioCodec: "aac", audioBitrate: "192k", outputSuffix: "-converted" });
  const mp3 = await tools.convert(sender, { ...item }, { outputFormat: "mp3" });
  const gif = await tools.convert(sender, { ...item }, { outputFormat: "gif", gifFps: 5, gifWidth: 160 });
  const repaired = await tools.repair(sender, { ...item });
  const remuxed = await tools.remux(sender, { ...item }, { outputFormat: "mkv" });

  const inspect = async (file) => {
    const probe = await probeMedia(file);
    return {
      file: path.basename(file),
      bytes: fs.existsSync(file) ? fs.statSync(file).size : 0,
      format: probe.format?.format_name,
      codecs: (probe.streams || []).map((s) => s.codec_name),
    };
  };
  const outputs = [await inspect(mp4), await inspect(mp3), await inspect(gif), await inspect(repaired), await inspect(remuxed)];
  const result = {
    ok: outputs.every((o) => o.bytes > 0),
    dataDir,
    outputs,
    progress: {
      count: events.length,
      states: [...new Set(events.map((e) => e.state))],
      tools: [...new Set(events.map((e) => e.toolName))],
      maxPercent: Math.max(0, ...events.map((e) => e.percent || 0)),
    },
  };
  if (!result.progress.states.includes("complete")) result.ok = false;
  fs.writeFileSync("F:/Stacher-Reverse-Project/reports/ffmpeg-tools-e2e.json", JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  db.close();
  process.exit(result.ok ? 0 : 1);
})().catch((error) => {
  console.error(error.stack);
  fs.writeFileSync("F:/Stacher-Reverse-Project/reports/ffmpeg-tools-e2e.json", JSON.stringify({ ok: false, error: error.stack }, null, 2));
  process.exit(1);
});



