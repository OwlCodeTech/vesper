"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("events");
const { PassThrough } = require("node:stream");
const { YtDlpExecutor, AccessError, FormatUnavailableError } = require("../src/main/download/ytdlp");
const { YtDlpMetadataService: YtdlpService } = require("../src/main/download/ytdlp-service");

function fakeChild(lines, code = 0) {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = () => {};
  setTimeout(() => {
    for (const line of lines) child.stdout.emit("data", Buffer.from(line + "\n"));
    child.emit("close", code, null);
  }, 5);
  return child;
}

function makeTask() {
  return {
    arguments: ["--output", "x"],
    url: "https://example.com/v",
    state: "downloading",
    metadata: { id: "1", title: "", thumbnail: "", filename: "" },
    status: { percent_complete: 0, speed: "~", eta: "~", total: "~" },
    appendLog() {},
  };
}

test("parses metadata and progress from process output", async () => {
  const exec = new YtDlpExecutor({ binary: "fake", spawn: () => fakeChild(["[metadata] Demo,,thumb.jpg,,demo.mp4", "[download] 42.5% of 10MiB at 1MiB/s ETA 00:08"]) });
  const t = makeTask();
  await exec.start(t).done;
  assert.equal(t.metadata.title, "Demo");
  assert.equal(t.status.percent_complete, 42.5);
  assert.equal(t.status.speed, "1MiB/s");
});

test("requests UTF-8 and keeps the final path of a download with a Chinese filename", async () => {
  const finalPath = "D:/AgentDownloads/反重力科普.mkv";
  const exec = new YtDlpExecutor({ spawn: (_binary, args) => {
    assert.deepEqual(args.slice(-2), ["--encoding", "utf-8"]);
    return fakeChild(["[metadata] 反重力科普,,thumb.jpg,,download.mp4", "[final] " + finalPath]);
  } });
  const task = makeTask();
  await exec.start(task).done;
  assert.equal(task.metadata.title, "反重力科普");
  assert.equal(task.metadata.filename, finalPath);
  assert.equal(task.status.filename, finalPath);
});

test("classifies access and format errors", async () => {
  const exec = new YtDlpExecutor({ spawn: () => fakeChild(["ERROR: HTTP Error 403"], 1) });
  await assert.rejects(exec.start(makeTask()).done, AccessError);
  const exec2 = new YtDlpExecutor({ spawn: () => fakeChild(["ERROR: Requested format is not available"], 1) });
  await assert.rejects(exec2.start(makeTask()).done, FormatUnavailableError);
});

test("metadata load uses original print format", async () => {
  const calls = [];
  const service = new YtdlpService({ spawn: (binary, args) => {
    calls.push({ binary, args });
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    setTimeout(() => {
      child.stdout.emit("data", Buffer.from("[metadata] Title,,thumb.jpg,,clip.mp4,,https://x,,2,,false,,not_live\\n"));
      child.emit("close", 0);
    }, 1);
    return child;
  } });
  const task = { url: "https://example.com", metadataArguments: ["--cookies-from-browser", "chrome"] };
  const metadata = await service.loadMetadata(task);
  assert.equal(metadata.title, "Title");
  assert.equal(metadata.thumbnail, "thumb.jpg");
  assert.equal(metadata.filename, "clip.mp4");
  assert.equal(metadata.item_count, 2);
  assert.ok(calls[0].args.includes("--skip-download"));
  assert.ok(calls[0].args.includes("--cookies-from-browser"));
});

test("metadata preserves UTF-8 characters split across output chunks", async () => {
  const service = new YtdlpService({ spawn: (_binary, args) => {
    assert.deepEqual(args.slice(-2), ["--encoding", "utf-8"]);
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    setImmediate(() => {
      const prefix = "[metadata] ";
      const line = Buffer.from(prefix + "反重力科普,,thumb.jpg,,反重力科普.mp4,,https://example.com,,1,,false,,not_live\n");
      const split = Buffer.byteLength(prefix) + 1;
      child.stdout.write(line.subarray(0, split));
      child.stdout.end(line.subarray(split));
      child.emit("close", 0);
    });
    return child;
  } });
  const metadata = await service.loadMetadata({ url: "https://example.com", metadataArguments: [] });
  assert.equal(metadata.title, "反重力科普");
  assert.equal(metadata.filename, "反重力科普.mp4");
});

test("metadata decodes escaped yt-dlp titles and Windows paths", async () => {
  const line = String.raw`[metadata] "\u53cd\u91cd\u529b\u79d1\u666e",,NA,,"D:\\AgentDownloads\\\u53cd\u91cd\u529b\u79d1\u666e.mkv",,NA,,NA,,NA,,NA,,`;
  const service = new YtdlpService({ spawn: () => fakeChild([line]) });
  const metadata = await service.loadMetadata({ url: "https://example.com", metadataArguments: [] });
  assert.equal(metadata.title, "反重力科普");
  assert.equal(metadata.filename, "D:\\AgentDownloads\\反重力科普.mkv");
});
