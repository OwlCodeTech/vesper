"use strict";

const assert = require("node:assert/strict");
const { execFile } = require("node:child_process");
const { randomBytes, randomUUID } = require("node:crypto");
const { mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { promisify } = require("node:util");
const { main: runCli, parseCommand } = require("../src/cli/vesper-agent");
const { AgentDownloads } = require("../src/main/download/agent-downloads");
const { DownloadQueue, DownloadTask } = require("../src/main/download/download");
const { DownloadHistoryStore, recordFromTask } = require("../src/main/download/download-history");
const { createEventForwarder } = require("../src/main/ipc/event-forwarder");
const { AgentServer } = require("../src/main/server/agent-server");

const runFile = promisify(execFile);
const subtitlesRoute = "/api/v1/subtitles";
const videoUrl = "https://www.youtube.com/watch?v=FA0AoBO02uU";

function createFakeSubtitleRegistry() {
  const jobs = new Map();
  const submissions = [];
  let activeId = null;

  function serviceError(status, code, message) {
    return Object.assign(new Error(message), { status, code });
  }

  return {
    jobs,
    submissions,
    setActive(id) {
      activeId = id;
    },
    submit({ filename, mode = "original", output = "srt", language = "auto" }) {
      if (!["original", "translated", "bilingual"].includes(mode)
          || !["srt", "soft", "hard"].includes(output)
          || typeof language !== "string"
          || !/^(?:auto|[a-z]{2,3})$/.test(language)) {
        throw serviceError(400, "BAD_REQUEST", "Invalid subtitle options.");
      }
      if (activeId) {
        throw serviceError(409, "SUBTITLES_BUSY", "Another subtitle job is already running.");
      }
      const id = randomUUID();
      const job = { id, state: "running", phase: "transcribing", percent: 15, result: null, error: null };
      activeId = id;
      jobs.set(id, job);
      submissions.push({ id, filename, mode, output, language });
      return { ...job };
    },
    status(id) {
      return jobs.has(id) ? { ...jobs.get(id) } : null;
    },
    cancel(id) {
      const job = jobs.get(id);
      if (!job) return null;
      if (job.state === "running") {
        job.state = "canceled";
        if (activeId === id) activeId = null;
      }
      return { ...job };
    },
    complete(id, result) {
      const job = jobs.get(id);
      Object.assign(job, { state: "complete", phase: "exporting", percent: 100, result });
      if (activeId === id) activeId = null;
      return { ...job };
    },
    fail(id, message) {
      const job = jobs.get(id);
      Object.assign(job, { state: "error", error: message });
      if (activeId === id) activeId = null;
      return { ...job };
    },
  };
}

async function setup(context, { withSubtitles = true } = {}) {
  const temporary = mkdtempSync(path.join(tmpdir(), "vesper-agent-subtitle-api-"));
  const historyPath = path.join(temporary, "history.json");
  const mediaPath = path.join(temporary, "已完成视频.mp4");
  writeFileSync(mediaPath, "video-bytes");
  const queue = new DownloadQueue({ autoSchedule: false, historyStore: new DownloadHistoryStore(historyPath) });
  queue.stopManager();
  const detach = createEventForwarder(() => {}, queue, {
    onTaskUpdate(task) { queue.historyStore.upsert(recordFromTask(task)); },
  });
  const downloads = new AgentDownloads({
    config: { list: () => ["default-configuration"], load: (name) => name },
    library: { getAllURLDetectionPatterns: () => [] },
    buildArgs: () => ({ args: [], metadata_args: [] }),
    ytdlp: {},
    queue,
  });
  const subtitles = withSubtitles ? createFakeSubtitleRegistry() : undefined;
  const token = randomBytes(32).toString("hex");
  const server = new AgentServer({ port: 0, token, downloads, subtitles });
  context.after(() => {
    server.stop();
    detach();
    rmSync(temporary, { recursive: true, force: true });
  });
  const port = await server.start();

  async function request(route, { method = "GET", body, auth = token, headers: extraHeaders } = {}) {
    const headers = { ...(auth ? { Authorization: `Bearer ${auth}` } : {}), ...extraHeaders };
    if (body !== undefined && !Object.hasOwn(headers, "Content-Type")) {
      headers["Content-Type"] = "application/json";
    }
    const response = await fetch(`http://127.0.0.1:${port}${route}`, {
      method,
      headers,
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  }

  return { temporary, mediaPath, queue, downloads, subtitles, token, port, request };
}

test("Agent subtitle routes require injected service, valid token, strict JSON allowlist and completed Agent download", async (context) => {
  const withoutSubtitles = await setup(context, { withSubtitles: false });
  assert.equal((await withoutSubtitles.request(subtitlesRoute, { method: "POST", body: { downloadId: randomUUID() } })).status, 404);

  const { temporary, mediaPath, queue, downloads, subtitles, request } = await setup(context);
  assert.equal((await request(subtitlesRoute, { method: "POST", body: { downloadId: randomUUID() }, auth: null })).status, 401);
  assert.equal((await request(`${subtitlesRoute}/${randomUUID()}`, { auth: "invalid" })).status, 401);
  assert.equal((await request(`${subtitlesRoute}/${randomUUID()}`, { method: "DELETE", auth: "invalid" })).status, 401);

  assert.equal((await request(subtitlesRoute, { method: "POST", body: "{", headers: { "Content-Type": "text/plain" } })).status, 400);
  assert.equal((await request(subtitlesRoute, { method: "POST", body: "{" })).status, 400);
  assert.equal((await request(subtitlesRoute, { method: "POST", body: [] })).status, 400);
  assert.equal((await request(subtitlesRoute, { method: "POST", body: { downloadId: "not-a-uuid" } })).status, 400);
  assert.equal((await request(subtitlesRoute, { method: "POST", body: { downloadId: randomUUID(), filename: mediaPath } })).status, 400);
  assert.equal((await request(subtitlesRoute, { method: "POST", body: { downloadId: randomUUID(), subtitlePath: "C:\\a.srt" } })).status, 400);
  assert.equal((await request(subtitlesRoute, { method: "POST", body: { downloadId: randomUUID(), language: "x".repeat(17 * 1024) } })).status, 413);
  assert.equal((await request(`${subtitlesRoute}/not-a-uuid`)).status, 404);
  assert.equal((await request(`${subtitlesRoute}/not-a-uuid`, { method: "DELETE" })).status, 404);

  const unknownDownload = await request(subtitlesRoute, { method: "POST", body: { downloadId: randomUUID() } });
  assert.equal(unknownDownload.status, 404);
  assert.equal(unknownDownload.body.error.code, "NOT_FOUND");

  const desktopTask = new DownloadTask({ url: videoUrl });
  desktopTask.state = "complete";
  desktopTask.metadata.filename = mediaPath;
  queue.addDownload(desktopTask);
  const desktopSubmit = await request(subtitlesRoute, { method: "POST", body: { downloadId: desktopTask.id } });
  assert.equal(desktopSubmit.status, 404);

  const { job: agentDownload } = downloads.submit({ url: videoUrl, requestId: randomUUID() });
  const liveTask = queue.downloadQueue.find((item) => item.id === agentDownload.id);
  liveTask.state = "downloading";
  const incomplete = await request(subtitlesRoute, { method: "POST", body: { downloadId: agentDownload.id } });
  assert.equal(incomplete.status, 409);
  assert.equal(incomplete.body.error.code, "DOWNLOAD_NOT_READY");

  liveTask.state = "complete";
  liveTask.metadata.filename = path.join(temporary, "missing.mp4");
  const missingFile = await request(subtitlesRoute, { method: "POST", body: { downloadId: agentDownload.id } });
  assert.equal(missingFile.status, 409);
  assert.equal(missingFile.body.error.code, "DOWNLOAD_NOT_READY");
  assert.equal(subtitles.submissions.length, 0);
});

test("Agent subtitle API submits, queries, cancels and maps validation and capacity errors", async (context) => {
  const { mediaPath, queue, downloads, subtitles, request } = await setup(context);
  const downloadId = randomUUID();
  downloads.submit({ url: videoUrl, requestId: downloadId });
  const task = queue.downloadQueue.find((item) => item.id === downloadId);
  task.state = "complete";
  task.metadata.filename = mediaPath;

  const badOption = await request(subtitlesRoute, {
    method: "POST",
    body: { downloadId, mode: "invalid" },
  });
  assert.equal(badOption.status, 400);
  assert.equal(badOption.body.error.code, "BAD_REQUEST");

  const created = await request(subtitlesRoute, {
    method: "POST",
    body: { downloadId, mode: "bilingual", output: "soft", language: "en" },
  });
  assert.equal(created.status, 202);
  assert.equal(created.body.data.state, "running");
  assert.deepEqual(subtitles.submissions, [{
    id: created.body.data.id,
    filename: mediaPath,
    mode: "bilingual",
    output: "soft",
    language: "en",
  }]);

  const busy = await request(subtitlesRoute, {
    method: "POST",
    body: { downloadId },
  });
  assert.equal(busy.status, 409);
  assert.equal(busy.body.error.code, "SUBTITLES_BUSY");

  const statusResponse = await request(`${subtitlesRoute}/${created.body.data.id.toUpperCase()}`);
  assert.equal(statusResponse.status, 200);
  assert.equal(statusResponse.body.data.id, created.body.data.id);

  const canceled = await request(`${subtitlesRoute}/${created.body.data.id}`, { method: "DELETE" });
  assert.equal(canceled.status, 200);
  assert.equal(canceled.body.data.state, "canceled");

  assert.equal((await request(`${subtitlesRoute}/${randomUUID()}`)).status, 404);
  assert.equal((await request(`${subtitlesRoute}/${randomUUID()}`, { method: "DELETE" })).status, 404);
});

test("Agent CLI supports subtitle-submit, subtitle-status, subtitle-wait and subtitle-cancel", async (context) => {
  const { temporary, mediaPath, queue, downloads, subtitles, token, port } = await setup(context);
  const downloadId = randomUUID();
  downloads.submit({ url: videoUrl, requestId: downloadId });
  const task = queue.downloadQueue.find((item) => item.id === downloadId);
  task.state = "complete";
  task.metadata.filename = mediaPath;

  const parsed = parseCommand(["subtitle-submit", downloadId, "--mode", "translated", "--output", "srt", "--language", "ja"]);
  assert.equal(parsed.command, "subtitle-submit");
  assert.equal(parsed.target, downloadId);
  assert.deepEqual({ ...parsed.values }, { mode: "translated", output: "srt", language: "ja" });
  assert.throws(() => parseCommand(["subtitle-submit"]), /subtitle-submit/);
  assert.throws(() => parseCommand(["subtitle-status", downloadId, "--mode", "original"]), /subtitle-status/);
  assert.throws(() => parseCommand(["subtitle-cancel", downloadId, "extra"]), /subtitle-cancel/);
  assert.throws(() => parseCommand(["subtitle-submit", downloadId, "--unknown"]), /subtitle-submit/);

  const env = {
    ...process.env,
    VESPER_AGENT_API_TOKEN: token,
    VESPER_AGENT_API_PORT: String(port),
  };
  const cliPath = path.resolve(__dirname, "../src/cli/vesper-agent.js");
  const execCli = async (...args) => {
    const { stdout } = await runFile(process.execPath, [cliPath, ...args], {
      env,
      windowsHide: true,
      timeout: 10_000,
      encoding: "utf8",
    });
    return JSON.parse(stdout).data;
  };

  const submitted = await execCli("subtitle-submit", downloadId, "--mode", "bilingual", "--output", "hard", "--language", "zh");
  assert.equal(submitted.state, "running");
  assert.equal((await execCli("subtitle-status", submitted.id)).id, submitted.id);

  const subtitlePath = path.join(temporary, "已完成视频.zh.srt");
  const videoPath = path.join(temporary, "已完成视频.subtitled.mp4");
  setTimeout(() => {
    subtitles.complete(submitted.id, { subtitlePath, videoPath });
  }, 150);

  const completed = await execCli("subtitle-wait", submitted.id, "--timeout-seconds", "5");
  assert.deepEqual(completed.result, { subtitlePath, videoPath });

  const second = await execCli("subtitle-submit", downloadId);
  const canceled = await execCli("subtitle-cancel", second.id);
  assert.equal(canceled.state, "canceled");

  const previousToken = process.env.VESPER_AGENT_API_TOKEN;
  const previousPort = process.env.VESPER_AGENT_API_PORT;
  process.env.VESPER_AGENT_API_TOKEN = token;
  process.env.VESPER_AGENT_API_PORT = String(port);
  try {
    process.exitCode = 0;
    const canceledWait = await runCli(["subtitle-wait", second.id, "--timeout-seconds", "2"]);
    assert.equal(canceledWait.state, "canceled");
    assert.equal(process.exitCode, 1);
    process.exitCode = 0;

    const third = await runCli(["subtitle-submit", downloadId]);
    await assert.rejects(
      () => runCli(["subtitle-wait", third.id, "--timeout-seconds", "1"]),
      (error) => error.code === "WAIT_TIMEOUT" && error.id === third.id,
    );
    subtitles.fail(third.id, "Whisper failed");
    process.exitCode = 0;
    const failedWait = await runCli(["subtitle-wait", third.id, "--timeout-seconds", "2"]);
    assert.equal(failedWait.state, "error");
    assert.equal(failedWait.error, "Whisper failed");
    assert.equal(process.exitCode, 1);
  } finally {
    process.exitCode = 0;
    if (previousToken === undefined) delete process.env.VESPER_AGENT_API_TOKEN;
    else process.env.VESPER_AGENT_API_TOKEN = previousToken;
    if (previousPort === undefined) delete process.env.VESPER_AGENT_API_PORT;
    else process.env.VESPER_AGENT_API_PORT = previousPort;
  }
});
