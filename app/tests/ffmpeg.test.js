"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("events");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { FFmpegManager, FFmpegCommand } = require("../src/main/media/ffmpeg");
const { FfmpegTools } = require("../src/main/media/ffmpeg-tools");

function fakeSpawn() {
  const calls = [];
  const spawn = (binary, args) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => { child.killed = true; };
    calls.push({ binary, args, child });
    setTimeout(() => child.emit("close", 0, null), 5);
    return child;
  };
  spawn.calls = calls;
  return spawn;
}

test("output path suffixes match media type", () => {
  assert.equal(FFmpegManager.buildOutputPath("video.mp4", { outputFormat: "mp3" }), "video-audio.mp3");
  assert.equal(FFmpegManager.buildOutputPath("video.mp4", { outputFormat: "gif" }), "video-gif.gif");
  assert.equal(FFmpegManager.buildOutputPath("video.mp4", { outputFormat: "mp4", trim: true }), "video-clip.mp4");
  assert.equal(FFmpegManager.buildOutputPath("video.mp4", { outputFormat: "mp4" }), "video-converted.mp4");
});

test("commands execute through a serial queue", async () => {
  const spawn = fakeSpawn();
  const manager = new FFmpegManager({ spawn });
  const first = new FFmpegCommand({ input: "a.mp4", output: "a.mp3", itemHash: "h1" });
  const second = new FFmpegCommand({ input: "b.mp4", output: "b.mp3", itemHash: "h2" });
  const p1 = manager.add(first);
  const p2 = manager.add(second);
  assert.equal(manager.getQueueLength(), 2);
  await Promise.all([p1, p2]);
  assert.equal(spawn.calls.length, 2);
  assert.deepEqual(spawn.calls[1].args, ["-i", "b.mp4", "b.mp3"]);
  assert.equal(manager.getQueueLength(), 0);
});

test("cancelByItemHash removes queued work", async () => {
  const spawn = fakeSpawn();
  const manager = new FFmpegManager({ spawn });
  const first = new FFmpegCommand({ input: "a.mp4", output: "a.mp3", itemHash: "h1" });
  const second = new FFmpegCommand({ input: "b.mp4", output: "b.mp3", itemHash: "h2" });
  const p1 = manager.add(first);
  const p2 = manager.add(second);
  assert.equal(manager.cancelByItemHash("h2"), true);
  await assert.rejects(p2, /canceled/);
  await p1;
  assert.equal(manager.getQueueLength(), 0);
});

test("remux uses stream copy and a new container without re-encoding", async () => {
  let captured = null;
  const tools = new FfmpegTools({
    ffmpeg: { add: async (command) => { captured = command; return { stdout: Buffer.alloc(0) }; } },
    FFmpegCommand,
  });
  tools.importResult = async () => {};
  const output = await tools.runTool({ send() {} }, "remux", { filename: "video.mp4", duration: 10, hash: "h1" }, { outputFormat: "mkv" });
  assert.equal(output, "video-remux.mkv");
  assert.deepEqual(captured.options.slice(0, 4), ["-map", "0", "-c", "copy"]);
  assert.ok(!captured.options.includes("libx264"));
});



test("compose builds a two-track picture-in-picture filter and input", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-compose-"));
  const overlay = path.join(dir, "overlay.mp4");
  fs.writeFileSync(overlay, "x");
  let captured = null;
  const tools = new FfmpegTools({
    ffmpeg: { add: async (command) => { captured = command; return { stdout: Buffer.alloc(0) }; } },
    FFmpegCommand,
  });
  tools.importResult = async () => {};
  const output = await tools.runTool({ send() {} }, "compose", { filename: "base.mp4", duration: 10, hash: "base" }, {
    overlayPath: overlay, startTime: 2, endTime: 6, position: "top-right", widthPercent: 30,
  });
  assert.equal(output, "base-pip.mp4");
  assert.deepEqual(captured.inputArgs, ["-i", overlay]);
  const filter = captured.options[captured.options.indexOf("-filter_complex") + 1];
  assert.match(filter, /overlay=W-w-20:20/);
  assert.match(filter, /between\(t,2,6\)/);
  assert.match(filter, /scale=iw\*0\.300:-2/);
  assert.deepEqual(captured.options.slice(captured.options.indexOf("-c:a"), captured.options.indexOf("-c:a") + 2), ["-c:a", "aac"]);
});

test("compose rejects an end time before the start time", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-compose-invalid-"));
  const overlay = path.join(dir, "overlay.mp4");
  fs.writeFileSync(overlay, "x");
  const tools = new FfmpegTools({ ffmpeg: { add: async () => ({}) }, FFmpegCommand });
  tools.importResult = async () => {};
  await assert.rejects(
    tools.runTool({ send() {} }, "compose", { filename: "base.mp4", duration: 10, hash: "base" }, { overlayPath: overlay, startTime: 6, endTime: 2 }),
    /end time/,
  );
});


test("compose can mix overlay audio with the base track", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-compose-audio-"));
  const overlay = path.join(dir, "overlay.mp4");
  fs.writeFileSync(overlay, "x");
  let captured = null;
  const tools = new FfmpegTools({ ffmpeg: { add: async (command) => { captured = command; return {}; } }, FFmpegCommand });
  tools.hasAudioStream = async () => true;
  tools.importResult = async () => {};
  await tools.runTool({ send() {} }, "compose", { filename: "base.mp4", duration: 10, hash: "base" }, {
    overlayPath: overlay, mixOverlayAudio: true, baseVolume: 80, overlayVolume: 120,
  });
  const filter = captured.options[captured.options.indexOf("-filter_complex") + 1];
  assert.match(filter, /amix=inputs=2/);
  assert.match(filter, /\[0:a\]volume=0\.800/);
  assert.match(filter, /\[1:a\]volume=1\.200/);
  assert.ok(captured.options.some((value, index) => value === "-map" && captured.options[index + 1] === "[a]"));
});

test("compose rejects audio mixing when the overlay has no audio", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-compose-noaudio-"));
  const overlay = path.join(dir, "overlay.mp4");
  fs.writeFileSync(overlay, "x");
  const tools = new FfmpegTools({ ffmpeg: { add: async () => ({}) }, FFmpegCommand });
  tools.hasAudioStream = async (file) => !String(file).includes("overlay");
  tools.importResult = async () => {};
  await assert.rejects(
    tools.runTool({ send() {} }, "compose", { filename: "base.mp4", duration: 10, hash: "base" }, { overlayPath: overlay, mixOverlayAudio: true }),
    /no audio stream/,
  );
});
