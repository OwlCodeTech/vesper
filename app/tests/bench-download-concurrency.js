"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createServer } = require("node:http");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");
const { _electron } = require("@playwright/test");

const appRoot = path.resolve(__dirname, "..");
const testData = fs.mkdtempSync(path.join(os.tmpdir(), "vesper-concurrency-"));
const reportFile = path.resolve(process.argv[2] || path.join(testData, "concurrency.json"));
const fixture = fs.readFileSync(path.join(appRoot, "..", "test-media", "sample-5s.mp4"));
const legacyTools = path.join(os.homedir(), ".stacher");
const streamBytes = 256 * 1024 * 1024;
const concurrentDownloads = 8;
const samplingInterval = 30000;
const sampleCount = 60;
const streams = new Set();
const samples = [];

const server = createServer((request, response) => {
  const rangeStart = Number(request.headers.range?.match(/^bytes=(\d+)-/)?.[1] || 0);
  const headers = { "Content-Type": "video/mp4", "Accept-Ranges": "bytes", "Content-Length": streamBytes - rangeStart };
  if (rangeStart) headers["Content-Range"] = `bytes ${rangeStart}-${streamBytes - 1}/${streamBytes}`;
  response.writeHead(rangeStart ? 206 : 200, headers);
  if (request.method === "HEAD") {
    response.end();
    return;
  }
  response.flushHeaders();
  streams.add(response);
  let position = rangeStart;
  const timer = setInterval(() => {
    if (response.writableNeedDrain) return;
    const begin = position % fixture.length;
    const chunk = fixture.subarray(begin, begin + Math.min(4096, streamBytes - position));
    response.write(chunk);
    position += chunk.length;
    if (position >= streamBytes) response.end();
  }, 100);
  response.on("close", () => {
    clearInterval(timer);
    streams.delete(response);
  });
});

function record(status, details) {
  fs.writeFileSync(reportFile, JSON.stringify({ status, generatedAt: new Date().toISOString(), testData, samples, ...details }, null, 2) + "\n");
}

async function readQueue(page) {
  return page.evaluate(() => globalThis.API.getDownloadState());
}

async function run() {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  let app;
  let started;
  let queue = [];

  try {
    app = await _electron.launch({
      executablePath: require("electron"),
      args: [appRoot],
      cwd: appRoot,
      env: {
        ...process.env,
        VESPER_DATA: testData,
        VESPER_YTDLP: process.env.VESPER_YTDLP || path.join(legacyTools, "yt-dlp.exe"),
        VESPER_FFMPEG: process.env.VESPER_FFMPEG || path.join(legacyTools, "ffmpeg.exe"),
      },
    });
    const page = await app.firstWindow();
    await page.waitForFunction(() => Boolean(globalThis.document.querySelector('[data-view="tools"]').onclick));
    await page.evaluate(async ({ port, testData, concurrentDownloads }) => {
      const api = globalThis.API;
      const localOptions = ["--ignore-config", "--proxy", "", "--socket-timeout", "15", "--no-playlist"];
      await api.setMaxConcurrentDownloads(concurrentDownloads);
      globalThis.downloadProgressSample = new Map();
      api.onDownloadProgress(({ metadata, status }) => {
        const previous = globalThis.downloadProgressSample.get(metadata.id) || 0;
        if (status.percent_complete > 0) globalThis.downloadProgressSample.set(metadata.id, previous + 1);
      });
      await Promise.all(Array.from({ length: concurrentDownloads }, (_, index) => api.download(
        `http://127.0.0.1:${port}/benchmark-${index}.mp4`,
        [...localOptions, "--output", `${testData}/benchmark-${index}.mp4`],
        localOptions, "default-configuration", false, [], []
      )));
    }, { port: server.address().port, testData, concurrentDownloads });

    const startupDeadline = Date.now() + 60000;
    do {
      queue = await readQueue(page);
      if (streams.size === concurrentDownloads && queue.every((item) => item.state === "downloading" && item.status.percent_complete > 0)) break;
      await delay(500);
    } while (Date.now() < startupDeadline);
    if (streams.size !== concurrentDownloads || queue.length !== concurrentDownloads || queue.some((item) => item.status.percent_complete <= 0)) {
      throw new Error("Eight streams did not advance during startup");
    }

    started = Date.now();
    console.log("Eight live downloads started at " + new Date(started).toISOString());
    for (let index = 0; index <= sampleCount; index += 1) {
      await delay(Math.max(0, started + index * samplingInterval - Date.now()));
      const sampleStarted = Date.now();
      queue = await readQueue(page);
      const metrics = await app.evaluate(({ app }) => app.getAppMetrics());
      const renderers = metrics.filter((process) => process.type === "Tab");
      const sample = {
        elapsedSeconds: Math.round((Date.now() - started) / 1000),
        active: queue.filter((item) => item.state === "downloading").length,
        openStreams: streams.size,
        rendererCpu: renderers.reduce((sum, process) => sum + process.cpu.percentCPUUsage, 0),
        rendererWorkingSetKB: renderers.reduce((sum, process) => sum + process.memory.workingSetSize, 0),
        probeMs: Date.now() - sampleStarted,
        minProgress: Math.min(...queue.map((item) => item.status.percent_complete)),
      };
      samples.push(sample);
      record("running", { started });
      if (index % 4 === 0) console.log(JSON.stringify(sample));
      if (sample.active !== concurrentDownloads || sample.openStreams !== concurrentDownloads) {
        throw new Error("Expected eight active downloads throughout the run");
      }
    }

    const progressEvents = await page.evaluate(() => [...globalThis.downloadProgressSample.values()]);
    if (progressEvents.length !== concurrentDownloads || progressEvents.some((count) => count < 10)) {
      throw new Error("Expected at least ten progress updates per download");
    }
    await page.evaluate(async () => {
      const tasks = await globalThis.API.getDownloadState();
      await Promise.all(tasks.map((task) => globalThis.API.cancelDownload(task.metadata.id)));
    });
    for (let retry = 0; streams.size && retry < 20; retry += 1) await delay(500);
    if (streams.size) throw new Error("Download streams remained after cancellation");
    record("passed", { started, progressEvents, canceledStreams: concurrentDownloads });
    console.log("30-minute concurrency run completed: " + reportFile);
  } catch (error) {
    record("failed", {
      started,
      openStreams: streams.size,
      queue: queue.map((item) => ({ state: item.state, progress: item.status?.percent_complete, logTail: item.log?.slice(-3) })),
      error: error.message,
    });
    throw error;
  } finally {
    await app?.close();
    server.closeAllConnections();
    server.close();
  }
}

run().catch((error) => {
  console.error(error.stack);
  process.exitCode = 1;
});
