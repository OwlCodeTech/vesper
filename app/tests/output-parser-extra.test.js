"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("events");
const { YtDlpExecutor } = require("../src/main/download/ytdlp");
const { DownloadTask } = require("../src/main/download/download");

function task() {
  return new DownloadTask({ url: "https://example.com/v", arguments: [], executor: { start: async () => ({ done: Promise.resolve({}) }) } });
}

function fakeChild(lines) {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  setTimeout(() => {
    for (const line of lines) child.stdout.emit("data", Buffer.from(line + "\n"));
    child.emit("close", 0, null);
  }, 5);
  return child;
}

test("extracting url records lastSeenUrl", async () => {
  const t = task();
  const exec = new YtDlpExecutor({ spawn: () => fakeChild(["[youtube] Extracting URL: https://www.youtube.com/watch?v=abc"]) });
  await exec.start(t).done;
  assert.equal(t.lastSeenUrl, "https://www.youtube.com/watch?v=abc");
});

test("extracting url ignores non-url tail", async () => {
  const t = task();
  const exec = new YtDlpExecutor({ spawn: () => fakeChild(["[youtube] Extracting URL: abc"]) });
  await exec.start(t).done;
  assert.equal(t.lastSeenUrl, "");
});

test("comment progress sets sub_state and percent", async () => {
  const t = task();
  const exec = new YtDlpExecutor({ spawn: () => fakeChild(["[download] Downloading comment API JSON (45/100)"]) });
  await exec.start(t).done;
  assert.equal(t.subState, "downloading_comments");
  assert.equal(t.status.percent_complete, 45);
});

test("metadata parser noise lines are not classified as errors", async () => {
  const t = task();
  const exec = new YtDlpExecutor({ spawn: () => fakeChild([
    "[MetadataParser] parsing failed",
    "WARNING: cannot replace in field metadata",
  ]) });
  await exec.start(t).done;
  assert.equal(t.activeError, null);
});


test("playlist_data lines become playlist items", async () => {
  const t = task();
  const events = [];
  t.on("playlist_item_complete", (_task, item) => events.push(item));
  const line1 = '[playlist_data] id1,,PL,,pid,,1,,One,,a.jpg,,desc,,https://y/1,,one.mp4,,https://y/1,,2';
  const line2 = '[playlist_data] id2,,PL,,pid,,2,,Two,,b.jpg,,desc,,https://y/2,,two.mp4,,https://y/2,,2';
  const exec = new YtDlpExecutor({ spawn: () => fakeChild([line1, line2]) });
  await exec.start(t).done;
  assert.equal(t.playlistItems.length, 2);
  assert.equal(t.playlistItems[0].title, "One");
  assert.equal(t.playlistItems[1].playlist_index, 2);
  assert.equal(t.getState().playlist_items.length, 2);
  assert.equal(events.length, 2);
});
