"use strict";

const assert = require("node:assert/strict");
const { randomBytes, randomUUID } = require("node:crypto");
const { mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { DownloadQueue, DownloadTask } = require("../src/main/download/download");
const { DownloadHistoryStore, recordFromTask } = require("../src/main/download/download-history");
const { AgentDownloads } = require("../src/main/download/agent-downloads");
const { AgentServer, readAgentPort } = require("../src/main/server/agent-server");
const { createEventForwarder } = require("../src/main/ipc/event-forwarder");

const downloadsRoute = "/api/v1/downloads";
const previewRoute = "/api/v1/ytdlp/preview";
const videoUrl = "https://www.youtube.com/watch?v=FA0AoBO02uU";
const shortUrl = "https://youtu.be/FA0AoBO02uU?si=example&list=PLabc";

async function setup(context) {
  const temporary = mkdtempSync(path.join(tmpdir(), "vesper-agent-api-"));
  const historyPath = path.join(temporary, "history.json");
  const output = path.join(temporary, "测试视频.mp4");
  const ffmpegPath = path.join(temporary, "ffmpeg.exe");
  const denoPath = path.join(temporary, "deno.exe");
  writeFileSync(ffmpegPath, "");
  writeFileSync(denoPath, "");
  const queue = new DownloadQueue({ autoSchedule: false, historyStore: new DownloadHistoryStore(historyPath) });
  queue.stopManager();
  const metadataCalls = [];
  const imports = [];
  let settleDownload;
  const finished = new Promise((resolve) => { settleDownload = resolve; });
  queue.setTaskDefaults({
    executor: {
      start(task) {
        task.status.phase = "downloading";
        task.status.percent_complete = 45;
        return { done: finished };
      },
    },
    onComplete: (task) => { imports.push(task.metadata.filename); },
  });
  const detach = createEventForwarder(() => {}, queue, {
    onTaskUpdate(task) { queue.historyStore.upsert(recordFromTask(task)); },
  });
  const dependencies = {
    config: {
      list: () => ["default-configuration", "YouTube", "Other"],
      load: (name) => name,
    },
    library: {
      getAllURLDetectionPatterns: () => [{ pattern: "youtu.be", configuration_name: "YouTube", enabled: 1 }],
    },
    buildArgs: (name) => ({
      args: ["--format", name === "YouTube" ? "best" : "worst", "--cookies-from-browser", "chrome"],
      metadata_args: ["--cookies-from-browser", "chrome", "--proxy", "http://proxy.test:7897"],
      prescript: ["should-not-run"],
      postscript: ["should-not-run"],
    }),
    ytdlp: {
      async getMediaInfo(url, args, options) {
        metadataCalls.push({ url, args, options });
        return { title: "测试视频", uploader: "示例频道", duration: 40, privateDetails: "excluded" };
      },
    },
    queue, ffmpegPath, denoPath,
  };
  const downloads = new AgentDownloads(dependencies);
  const token = randomBytes(32).toString("hex");
  const server = new AgentServer({ port: 0, token, downloads });
  context.after(() => {
    server.stop();
    detach();
    rmSync(temporary, { recursive: true, force: true });
  });
  const port = await server.start();

  async function request(route, body, auth = token) {
    const headers = auth ? { Authorization: `Bearer ${auth}` } : {};
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const response = await fetch(`http://127.0.0.1:${port}${route}`, {
      method: body === undefined ? "GET" : "POST",
      headers,
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }

  return { queue, request, server, output, metadataCalls, imports, settleDownload, dependencies, historyPath, ffmpegPath, denoPath };
}

test("Agent API binds to loopback and validates credentials, input and configuration", async (context) => {
  const { queue, request, server } = await setup(context);
  assert.equal(server.server.address().address, "127.0.0.1");
  assert.equal(readAgentPort(), 8787);
  assert.throws(() => readAgentPort("65536"), /between 1 and 65535/);
  const health = "/api/v1/health";
  assert.equal((await request(health, undefined, null)).status, 401);
  assert.equal((await request(downloadsRoute, { url: videoUrl }, "incorrect")).status, 401);
  assert.equal((await request(health)).body.data.apiVersion, "v1");
  for (const url of [
    "file:///C:/video.mp4",
    "http://127.0.0.1:8787/",
    "https://www.youtube.com.evil.test/watch?v=FA0AoBO02uU",
    "https://example.test@www.youtube.com/watch?v=FA0AoBO02uU",
    "https://www.youtube.com:8080/watch?v=FA0AoBO02uU",
    "https://www.youtube.com/playlist?list=PLabc",
  ]) {
    assert.equal((await request(downloadsRoute, { url })).status, 400, url);
  }
  assert.equal((await request(downloadsRoute, "{")).status, 400);
  assert.equal((await request(downloadsRoute, { url: videoUrl, args: ["--exec", "example"] })).status, 400);
  assert.equal((await request(downloadsRoute, { url: videoUrl, requestId: "malformed" })).status, 400);
  assert.equal((await request(downloadsRoute, { url: "x".repeat(17 * 1024) })).status, 413);
  const missing = await request(downloadsRoute, { url: videoUrl, configuration: "missing" });
  assert.equal(missing.status, 404);
  assert.equal(missing.body.error.code, "CONFIGURATION_NOT_FOUND");
  assert.equal(queue.downloadQueue.length, 0);
});

test("Agent preview uses saved network arguments and returns selected video metadata", async (context) => {
  const { queue, request, metadataCalls } = await setup(context);
  const preview = await request(previewRoute, { url: shortUrl, configuration: "Other" });
  assert.deepEqual(preview, {
    status: 200,
    body: { data: { url: videoUrl, configuration: "Other", title: "测试视频", uploader: "示例频道", duration: 40 } },
  });
  assert.equal(metadataCalls[0].url, videoUrl);
  assert.ok(metadataCalls[0].args.includes("--no-playlist"));
  assert.ok(metadataCalls[0].args.includes("--cookies-from-browser"));
  assert.ok(metadataCalls[0].args.includes("--proxy"));
  assert.ok(metadataCalls[0].options.signal instanceof AbortSignal);
  assert.equal(queue.downloadQueue.length, 0);
});

test("Agent jobs use the desktop queue, survive history reload and avoid duplicate submissions", async (context) => {
  const { queue, request, output, imports, settleDownload, dependencies, historyPath, ffmpegPath, denoPath } = await setup(context);
  const requestId = randomUUID();
  const replies = await Promise.all([
    request(downloadsRoute, { url: shortUrl, requestId }),
    request(downloadsRoute, { url: shortUrl, requestId }),
  ]);
  assert.deepEqual(replies.map((reply) => reply.status).sort(), [200, 202]);
  assert.ok(replies.every((reply) => reply.body.data.id === requestId && reply.body.data.configuration === "YouTube"));
  assert.equal((await request(downloadsRoute, { url: videoUrl, requestId })).status, 200);
  assert.equal((await request(downloadsRoute, { url: videoUrl, requestId, configuration: "Other" })).status, 409);
  const task = queue.downloadQueue[0];
  assert.equal(queue.downloadQueue.length, 1);
  assert.equal(task.url, videoUrl);
  assert.deepEqual(task.prescript, []);
  assert.deepEqual(task.postscript, []);
  assert.ok(task.arguments.includes("best"));
  assert.ok(task.arguments.includes(ffmpegPath));
  assert.ok(task.arguments.includes("deno:" + denoPath));
  assert.ok(task.arguments.includes("--no-playlist"));

  const desktopTask = new DownloadTask({ url: videoUrl });
  queue.addDownload(desktopTask);
  desktopTask.state = "paused";
  assert.equal((await request(`${downloadsRoute}/${desktopTask.id}`)).status, 404);
  assert.equal((await request(downloadsRoute)).body.data.length, 1);

  queue.process();
  const route = `${downloadsRoute}/${requestId}`;
  const inProgress = (await request(route)).body.data;
  assert.equal(inProgress.state, "downloading");
  assert.equal(inProgress.percent, 45);
  assert.equal(inProgress.filePath, null);
  assert.equal(Object.hasOwn(inProgress, "log"), false);
  writeFileSync(output, "downloaded bytes");
  const completed = new Promise((resolve) => task.once("complete", resolve));
  settleDownload({ metadata: { filename: output, title: "测试视频" } });
  await completed;
  const result = (await request(route)).body.data;
  assert.equal(result.state, "complete");
  assert.equal(result.percent, 100);
  assert.equal(result.filePath, output);
  assert.deepEqual(imports, [output]);

  const restored = new AgentDownloads({
    ...dependencies,
    queue: { downloadQueue: [], historyStore: new DownloadHistoryStore(historyPath) },
  });
  assert.deepEqual(restored.status(requestId), result);
  assert.equal(restored.submit({ url: videoUrl, requestId }).created, false);
  rmSync(output);
  assert.equal(restored.status(requestId).filePath, null);
  queue.removeFromQueueById(requestId);
  assert.equal((await request(route)).status, 404);
  assert.equal((await request(downloadsRoute, { url: videoUrl, requestId })).status, 409);
});
