"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("events");
const { YtDlpExecutor, AccessError, FormatUnavailableError } = require("../src/main/ytdlp");
const { YtDlpMetadataService: YtdlpService } = require("../src/main/ytdlp-service");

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
