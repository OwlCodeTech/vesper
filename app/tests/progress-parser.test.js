"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("events");
const { YtDlpExecutor, PROGRESS_TEMPLATE, PROGRESS_TEMPLATE_FLAG, PROGRESS_DELTA } = require("../src/main/download/ytdlp");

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
    status: { percent_complete: 0, speed: "~", eta: "~", total: "~", download_count: 0 },
    appendLog() {},
  };
}

test("start injects original progress template and delta without mutating task args", () => {
  let captured = null;
  const exec = new YtDlpExecutor({ binary: "fake", spawn: (bin, args) => { captured = args; return fakeChild([]); } });
  const task = makeTask();
  exec.start(task);
  assert.ok(captured.includes(PROGRESS_TEMPLATE_FLAG), JSON.stringify(captured));
  assert.ok(captured.includes(PROGRESS_TEMPLATE), "template value must be present");
  assert.ok(captured.includes("--progress-delta"));
  assert.equal(captured[captured.indexOf("--progress-delta") + 1], "0.5");
  assert.deepEqual(task.arguments, ["--output", "x"], "task arguments must not be mutated");
});

test("does not double-inject when template already present", () => {
  let captured = null;
  const exec = new YtDlpExecutor({ binary: "fake", spawn: (bin, args) => { captured = args; return fakeChild([]); } });
  const task = makeTask();
  task.arguments = [PROGRESS_TEMPLATE_FLAG, PROGRESS_TEMPLATE];
  exec.start(task);
  assert.equal(captured.filter((a) => a === PROGRESS_TEMPLATE_FLAG).length, 1);
});

test("parses original comma-separated [vesper] progress fields", async () => {
  const exec = new YtDlpExecutor({
    binary: "fake",
    spawn: () => fakeChild(["[vesper]  42.5%, 1.20MiB/s, 00:08,  10.00MiB, downloading, 00:03, video.mp4]"]),
  });
  const task = makeTask();
  await exec.start(task).done;
  assert.equal(task.status.percent_complete, 42.5);
  assert.equal(task.status.speed, "1.20MiB/s");
  assert.equal(task.status.eta, "00:08");
  assert.equal(task.status.total, "10.00MiB");
  assert.equal(task.status.status, "downloading");
  assert.equal(task.status.elapsed, "00:03");
  assert.equal(task.status.filename, "video.mp4");
});

test("publishes carriage-return separated progress before the process exits", async () => {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  const executor = new YtDlpExecutor({ binary: "fake", spawn: () => child });
  const task = makeTask();
  const run = executor.start(task);
  child.stdout.emit("data", Buffer.from("\r[vesper] 12.5%, 1MiB/s, 00:08, 4MiB, downloading, 00:01, video.mp4]\r[vesper] 20"));
  assert.equal(task.status.percent_complete, 12.5);
  child.stdout.emit("data", Buffer.from(".0%, 1MiB/s, 00:07, 4MiB, downloading, 00:02, video.mp4]\r"));
  assert.equal(task.status.percent_complete, 20);
  child.emit("close", 0);
  await run.done;
});

test("download_count increments when progress reaches 100.0%", async () => {
  const exec = new YtDlpExecutor({
    binary: "fake",
    spawn: () => fakeChild([
      "[vesper]  50.0%, 1MiB/s, 00:02, 4MiB, downloading, 00:01, a.mp4]",
      "[vesper] 100.0%, 1MiB/s, 00:00, 4MiB, finished, 00:02, a.mp4]",
    ]),
  });
  const task = makeTask();
  await exec.start(task).done;
  assert.equal(task.status.download_count, 1);
  assert.equal(task.status.percent_complete, 100);
});

test("falls back to plain [download] line parsing when template absent", async () => {
  const exec = new YtDlpExecutor({ binary: "fake", spawn: () => fakeChild(["[download]  33.3% of 9.00MiB at 2.00MiB/s ETA 00:05"]) });
  const task = makeTask();
  await exec.start(task).done;
  assert.equal(task.status.percent_complete, 33.3);
  assert.equal(task.status.speed, "2.00MiB/s");
});

test("each 100.0% line increments download_count (original behaviour)", async () => {
  const exec = new YtDlpExecutor({
    binary: "fake",
    spawn: () => fakeChild([
      "[vesper] 100.0%, 1MiB/s, 00:00, 4MiB, finished, 00:01, a.mp4]",
      "[vesper] 100.0%, 1MiB/s, 00:00, 5MiB, finished, 00:01, b.mp4]",
    ]),
  });
  const task = makeTask();
  await exec.start(task).done;
  assert.equal(task.status.download_count, 2, "original increments per 100.0% line");
});

test("percent formatting with spaces is still parsed", async () => {
  const exec = new YtDlpExecutor({ binary: "fake", spawn: () => fakeChild(["  [vesper]  7.2%, -, 01:02,  3.00MiB, downloading, 00:05, v.mp4]"]) });
  const task = makeTask();
  await exec.start(task).done;
  assert.equal(task.status.percent_complete, 7.2);
  assert.equal(task.status.total, "3.00MiB");
});

test("injects after_move playlist_data print with all 42 fields", () => {
  let captured = null;
  const exec = new YtDlpExecutor({ binary: "fake", spawn: (bin, args) => { captured = args; return fakeChild([]); } });
  exec.start(makeTask());
  const idx = captured.findIndex((a) => typeof a === "string" && a.indexOf("after_move:[playlist_data]") === 0);
  assert.ok(idx >= 0, "playlist_data print must be injected");
  const template = captured[idx];
  const fieldCount = (template.match(/%\(/g) || []).length;
  assert.equal(fieldCount, 42, "expected 42 playlist fields, got " + fieldCount);
  for (const name of ["id", "playlist_index", "title", "filename", "webpage_url", "uploader", "duration", "heatmap"]) {
    assert.ok(template.indexOf("%(" + name + ")s") >= 0, "missing field " + name);
  }
});

test("injects original replace-in-metadata sanitization passes", () => {
  let captured = null;
  const exec = new YtDlpExecutor({ binary: "fake", spawn: (bin, args) => { captured = args; return fakeChild([]); } });
  exec.start(makeTask());
  const idxs = [];
  captured.forEach((a, i) => { if (a === "--replace-in-metadata") idxs.push(i); });
  assert.equal(idxs.length, 2, "expected two replace-in-metadata passes");
  const first = captured.slice(idxs[0], idxs[0] + 3);
  assert.match(first[1], /^id,playlist_title,/, "field list must be applied");
  assert.equal(first[2], "\n", "newlines are the source pattern");
  assert.equal(captured[idxs[0] + 3], "{BR}", "newlines become {BR}");
  const second = captured.slice(idxs[1], idxs[1] + 4);
  assert.equal(second[2], String.fromCharCode(34), "double quote source");
  assert.equal(second[3], String.fromCharCode(39), "double quotes become single quotes");
  assert.ok(captured.includes("--no-quiet"), "--no-quiet must be present");
});
