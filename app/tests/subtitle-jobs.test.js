"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs/promises");
const fsSync = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { SubtitleJobs, SubtitleProcessor, parseSrt, renderSrt } = require("../src/main/media/subtitle-jobs");
const { translateSubtitles } = require("../src/main/media/subtitle-translation");
const { VesperDatabase } = require("../src/main/library/database");
const { LibraryRepository } = require("../src/main/library/library-repository");

function findRealFfmpeg() {
  const candidates = [
    process.env.VESPER_FFMPEG,
    path.join(os.homedir(), ".stacher", process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg"),
    process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg",
  ].filter(Boolean);
  for (const binary of candidates) {
    try {
      execFileSync(binary, ["-version"], { stdio: "ignore", windowsHide: true });
      return binary;
    } catch {}
  }
  return null;
}

test("parseSrt and renderSrt preserve timestamps and reject malformed blocks", () => {
  const raw = "\uFEFF1\r\n00:00:01,250 --> 00:00:03.500\r\nHello world\r\nSecond line\r\n\r\n2\r\n00:01:00,000 --> 00:01:02,000\r\nDone\r\n";
  const cues = parseSrt(raw);
  assert.equal(cues.length, 2);
  assert.deepEqual(cues[0], { t_ms: 1250, end_t_ms: 3500, text: "Hello world\nSecond line" });
  assert.deepEqual(cues[1], { t_ms: 60000, end_t_ms: 62000, text: "Done" });
  assert.deepEqual(parseSrt(renderSrt(cues)), cues);

  assert.throws(() => parseSrt("   "), /未生成有效字幕/);
  assert.throws(() => parseSrt("1\n\n2\n00:00:01,000 --> 00:00:02,000\nOk"), /第 1 条 SRT 字幕格式不正确/);
  assert.throws(() => parseSrt("1\n00:00:05,000 --> 00:00:05,000\nZero"), /时间无效/);
  assert.throws(() => parseSrt("1\n00:00:05,000 --> 00:00:06,000\n   "), /格式不正确/);
});

test("translateSubtitles validates local models, batches cues, rejects bad schemas and honors abort", async () => {
  const controller = new AbortController();
  await assert.rejects(() => translateSubtitles([{ t_ms: 0, end_t_ms: 1000, text: "hi" }], {
    model: "", signal: controller.signal, onProgress() {},
  }), /VESPER_SUBTITLE_TRANSLATION_MODEL/);

  await assert.rejects(() => translateSubtitles([{ t_ms: 0, end_t_ms: 1000, text: "hi" }], {
    model: "qwen3:cloud", signal: controller.signal, onProgress() {},
  }), /VESPER_SUBTITLE_TRANSLATION_MODEL/);

  await assert.rejects(() => translateSubtitles([{ t_ms: 0, end_t_ms: 1000, text: "hi" }], {
    model: "qwen2.5:7b",
    signal: controller.signal,
    onProgress() {},
    request: async (route) => (route === "/api/tags" ? { models: [{ name: "qwen2.5:7b", remote_host: "https://remote.example" }] } : {}),
  }), /本地模型/);

  const cues = Array.from({ length: 15 }, (_unused, index) => ({
    t_ms: index * 1000,
    end_t_ms: (index + 1) * 1000,
    text: `Line ${index + 1}`,
  }));
  const batchesSeen = [];
  const progressSeen = [];
  const translated = await translateSubtitles(cues, {
    model: "qwen2.5:7b",
    signal: controller.signal,
    onProgress: (fraction) => progressSeen.push(fraction),
    request: async (route, body) => {
      if (route === "/api/tags") return { models: [{ name: "qwen2.5:7b" }] };
      const batch = JSON.parse(body.prompt);
      batchesSeen.push(batch.length);
      assert.equal(body.stream, false);
      assert.equal(body.think, false);
      return {
        response: JSON.stringify({
          translations: batch.map((item) => ({ id: item.id, text: `译文 ${item.id + 1}` })),
        }),
      };
    },
  });
  assert.deepEqual(batchesSeen, [12, 3]);
  assert.equal(translated.length, 15);
  assert.equal(translated[0], "译文 1");
  assert.equal(translated[14], "译文 15");
  assert.equal(progressSeen.at(-1), 1);

  await assert.rejects(() => translateSubtitles(cues.slice(0, 2), {
    model: "qwen2.5:7b",
    signal: controller.signal,
    onProgress() {},
    request: async (route) => {
      if (route === "/api/tags") return { models: [{ name: "qwen2.5:7b" }] };
      return { response: JSON.stringify({ translations: [{ id: 0, text: "只有一条" }] }) };
    },
  }), /条目不一致/);

  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(() => translateSubtitles(cues.slice(0, 1), {
    model: "qwen2.5:7b",
    signal: aborted.signal,
    onProgress() {},
    request: async () => { throw Object.assign(new Error("aborted"), { name: "AbortError" }); },
  }), (error) => error.name === "AbortError");
});

test("SubtitleJobs validates inputs, runs speech+bilingual flow, deduplicates outputs, and enforces single concurrency", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "vesper-sub-jobs-"));
  try {
    const mediaPath = path.join(tempDir, "lecture.mp4");
    const audioPath = path.join(tempDir, "voice.mp3");
    const imagePath = path.join(tempDir, "frame.png");
    const cliPath = path.join(tempDir, "whisper-cli.exe");
    const modelPath = path.join(tempDir, "ggml-base.bin");
    const badUtf8Srt = path.join(tempDir, "gbk.srt");
    await Promise.all([
      fs.writeFile(mediaPath, "fake-video"),
      fs.writeFile(audioPath, "fake-audio"),
      fs.writeFile(imagePath, "fake-image"),
      fs.writeFile(cliPath, "fake-cli"),
      fs.writeFile(modelPath, "fake-model"),
      fs.writeFile(badUtf8Srt, Buffer.from([0xC4, 0xE3, 0xBA, 0xC3])),
    ]);

    const indexed = [];
    const phases = [];
    const processor = new SubtitleProcessor({
      ffmpegPath: () => "ffmpeg",
      whisperCli: cliPath,
      whisperModel: modelPath,
      translationModel: "qwen2.5:7b",
      index: (filename, track, resolved) => indexed.push({ filename, track, resolved }),
      run: async (binary, args, options) => {
        if (options.label === "提取音轨") {
          await fs.writeFile(path.join(options.cwd, "speech.wav"), "wav-bytes");
          return "";
        }
        if (options.label === "语音转写") {
          options.onOutput?.("whisper_print_progress_callback: progress =  50%");
          await fs.writeFile(
            path.join(options.cwd, "source.srt"),
            "1\n00:00:00,500 --> 00:00:02,000\nAnti-gravity physics\n",
            "utf8",
          );
          return "";
        }
        throw new Error("unexpected run: " + binary + " " + args.join(" "));
      },
      translate: async (cues, { onProgress }) => {
        onProgress(1);
        return cues.map(() => "反重力物理学");
      },
    });
    const jobs = new SubtitleJobs(processor);

    assert.throws(() => jobs.run({ filename: "relative.mp4" }), (error) => error.status === 400 && error.code === "BAD_REQUEST");
    assert.throws(() => jobs.run({ filename: imagePath }), (error) => error.status === 400 && error.code === "BAD_REQUEST");
    assert.throws(() => jobs.run({ filename: audioPath, output: "hard" }), (error) => error.status === 400 && error.code === "BAD_REQUEST");
    await assert.rejects(() => jobs.run({ filename: mediaPath, subtitlePath: badUtf8Srt }), /UTF-8/);

    const first = await jobs.run(
      { filename: mediaPath, mode: "bilingual", output: "srt", language: "en" },
      (phase, percent) => phases.push({ phase, percent }),
      "hash-1",
    );
    assert.equal(first.videoPath, null);
    assert.equal(first.subtitlePath, path.join(tempDir, "lecture.bilingual.zh-Hans.srt"));
    const body = await fs.readFile(first.subtitlePath, "utf8");
    assert.match(body, /反重力物理学\nAnti-gravity physics/);
    assert.equal(indexed.length, 1);
    assert.equal(indexed[0].track.source, "local-bilingual");
    assert.equal(indexed[0].track.lang, "zh-Hans");
    assert.ok(phases.some((entry) => entry.phase === "transcribing" && entry.percent === 40));

    // Second run writes numbered copy instead of overwriting
    const second = await jobs.run({ filename: mediaPath, mode: "bilingual", output: "srt", language: "en" }, () => {}, "hash-2");
    assert.equal(second.subtitlePath, path.join(tempDir, "lecture (2).bilingual.zh-Hans.srt"));

    // Scratch directories are cleaned up
    const entries = await fs.readdir(tempDir);
    assert.equal(entries.some((name) => name.startsWith(".vesper-subtitle-")), false);

    // Concurrency conflict and cancellation
    const blockingJobs = new SubtitleJobs(new SubtitleProcessor({
      ffmpegPath: () => "ffmpeg",
      whisperCli: cliPath,
      whisperModel: modelPath,
      run: (_binary, _args, { signal }) => new Promise((_resolve, reject) => {
        if (signal.aborted) { reject(signal.reason); return; }
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      }),
    }));
    const submitted = blockingJobs.submit({ filename: mediaPath, mode: "original", output: "srt" });
    assert.equal(submitted.state, "running");
    assert.throws(() => blockingJobs.submit({ filename: mediaPath }), (error) => error.status === 409 && error.code === "SUBTITLES_BUSY");
    blockingJobs.cancel(submitted.id);
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(blockingJobs.status(submitted.id).state, "canceled");
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test("library preserves local-* subtitle tracks on reindex and finds CJK subtitle hits", async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "vesper-sub-lib-"));
  const database = new VesperDatabase({ dir: tempDir });
  try {
    const library = new LibraryRepository(database);
    const assetHash = "hash-cjk-1";
    const mediaPath = path.join(tempDir, "sample.mp4");
    const now = new Date().toISOString();
    database.db.prepare("INSERT INTO playlist(parentHash,hash,configuration,title,filename,uploader,duration,url,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?,?,?,?)")
      .run("parent-1", assetHash, "default-configuration", "反重力科普", mediaPath, "TestChannel", 60, "https://example.com/v/1", now, now);
    const playlistId = library.getPlaylistIdByHash(assetHash);
    library.persistSubtitleTrack({
      playlistId,
      assetHash,
      lang: "en",
      source: "manual",
      format: "srt",
      cues: [{ t_ms: 1000, end_t_ms: 3000, text: "Original platform caption" }],
    });
    library.persistSubtitleTrack({
      playlistId,
      assetHash,
      lang: "zh-Hans",
      source: "local-translated",
      format: "srt",
      cues: [{ t_ms: 4000, end_t_ms: 7000, text: "如果人类能够制造反重力装置" }],
    });

    library.deleteSubtitleTracks(playlistId, { keepLocal: true });
    const tracks = library.getSubtitleTracksForPlaylist(playlistId);
    assert.equal(tracks.length, 1);
    assert.equal(tracks[0].source, "local-translated");

    const hit = library.findFirstSubtitleHit(playlistId, "反重力");
    assert.ok(hit, "expected CJK subtitle hit");
    assert.equal(hit.t_ms, 4000);
    assert.equal(hit.lang, "zh-Hans");
  } finally {
    database.close();
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test("real FFmpeg exports MKV soft subtitles and MP4 hard subtitles (including no-audio video and Chinese path)", async (t) => {
  const ffmpegBinary = findRealFfmpeg();
  if (!ffmpegBinary) {
    t.skip("FFmpeg binary not available");
    return;
  }
  const ffprobeBinary = ffmpegBinary.replace(/ffmpeg(\.exe)?$/i, "ffprobe$1");
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "vesper-sub-ffmpeg-"));
  const chineseDir = path.join(tempDir, "中文目录");
  await fs.mkdir(chineseDir, { recursive: true });
  try {
    const videoWithAudio = path.join(chineseDir, "测试视频.mp4");
    const silentVideo = path.join(chineseDir, "无音轨测试.mp4");
    const inputSrt = path.join(chineseDir, "input.srt");
    await fs.writeFile(inputSrt, "1\n00:00:00,100 --> 00:00:01,500\nHello anti-gravity\n", "utf8");

    execFileSync(ffmpegBinary, [
      "-hide_banner", "-loglevel", "error", "-y",
      "-f", "lavfi", "-i", "color=c=black:s=320x240:d=2:r=24",
      "-f", "lavfi", "-i", "sine=frequency=440:duration=2",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", videoWithAudio,
    ], { windowsHide: true });

    execFileSync(ffmpegBinary, [
      "-hide_banner", "-loglevel", "error", "-y",
      "-f", "lavfi", "-i", "color=c=navy:s=320x240:d=2:r=24",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", silentVideo,
    ], { windowsHide: true });

    const processor = new SubtitleProcessor({
      ffmpegPath: () => ffmpegBinary,
      translate: async (cues, { onProgress }) => {
        onProgress(1);
        return cues.map(() => "你好，反重力世界");
      },
    });
    const jobs = new SubtitleJobs(processor);

    const softResult = await jobs.run({
      filename: videoWithAudio,
      subtitlePath: inputSrt,
      mode: "bilingual",
      output: "soft",
    });
    assert.ok(fsSync.existsSync(softResult.subtitlePath));
    assert.ok(fsSync.existsSync(softResult.videoPath));
    assert.match(softResult.videoPath, /\.bilingual\.zh-Hans\.subtitled\.mkv$/);
    const softProbe = JSON.parse(execFileSync(ffprobeBinary, [
      "-v", "error", "-show_entries", "stream=codec_type,codec_name", "-of", "json", softResult.videoPath,
    ], { encoding: "utf8", windowsHide: true }));
    const streamTypes = softProbe.streams.map((stream) => stream.codec_type);
    assert.ok(streamTypes.includes("video"));
    assert.ok(streamTypes.includes("audio"));
    assert.ok(streamTypes.includes("subtitle"));

    const hardResult = await jobs.run({
      filename: silentVideo,
      subtitlePath: inputSrt,
      mode: "translated",
      output: "hard",
    });
    assert.ok(fsSync.existsSync(hardResult.subtitlePath));
    assert.ok(fsSync.existsSync(hardResult.videoPath));
    assert.match(hardResult.videoPath, /\.zh-Hans\.subtitled\.mp4$/);
    const hardProbe = JSON.parse(execFileSync(ffprobeBinary, [
      "-v", "error", "-show_entries", "stream=codec_type,codec_name", "-of", "json", hardResult.videoPath,
    ], { encoding: "utf8", windowsHide: true }));
    assert.equal(hardProbe.streams.some((stream) => stream.codec_type === "video" && stream.codec_name === "h264"), true);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test("real FFmpeg converts existing MP4 mov_text subtitle streams when muxing soft MKV", async (t) => {
  const ffmpegBinary = findRealFfmpeg();
  if (!ffmpegBinary) {
    t.skip("FFmpeg binary not available");
    return;
  }
  const ffprobeBinary = ffmpegBinary.replace(/ffmpeg(\.exe)?$/i, "ffprobe$1");
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "vesper-sub-movtext-"));
  try {
    const existingSrt = path.join(tempDir, "existing.srt");
    const addedSrt = path.join(tempDir, "added.srt");
    const mp4WithMovText = path.join(tempDir, "with-sub.mp4");
    await fs.writeFile(existingSrt, "1\n00:00:00,100 --> 00:00:01,000\nExisting track\n", "utf8");
    await fs.writeFile(addedSrt, "1\n00:00:00,200 --> 00:00:01,200\nNew Chinese track\n", "utf8");

    execFileSync(ffmpegBinary, [
      "-hide_banner", "-loglevel", "error", "-y",
      "-f", "lavfi", "-i", "color=c=black:s=320x240:d=2:r=24",
      "-i", existingSrt,
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:s", "mov_text", mp4WithMovText,
    ], { windowsHide: true });

    const jobs = new SubtitleJobs(new SubtitleProcessor({ ffmpegPath: () => ffmpegBinary }));
    const result = await jobs.run({
      filename: mp4WithMovText,
      subtitlePath: addedSrt,
      mode: "original",
      output: "soft",
    });
    const probe = JSON.parse(execFileSync(ffprobeBinary, [
      "-v", "error", "-select_streams", "s", "-show_entries", "stream=codec_name", "-of", "json", result.videoPath,
    ], { encoding: "utf8", windowsHide: true }));
    assert.equal(probe.streams.length, 2);
    assert.ok(probe.streams.every((stream) => stream.codec_name === "subrip"));
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});
