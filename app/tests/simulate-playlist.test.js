"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { SimulatedDownload } = require("../src/main/diagnostics/simulator");

test("playlist mode reports total_downloads and item count in metadata", async (t) => {
  const task = new SimulatedDownload({
    mode: "playlist",
    items: [
      { title: "Episode 1", filename: "e1.mp4", totalBytes: 5 * 1024 * 1024 },
      { title: "Episode 2", filename: "e2.mp4", totalBytes: 6 * 1024 * 1024 },
      { title: "Episode 3", filename: "e3.mp4", totalBytes: 7 * 1024 * 1024 },
    ],
  });
  assert.equal(task.mode, "playlist");
  await task.start();
  t.after(() => { task.clear(); });
  assert.equal(task.state, "complete");
  const state = task.getState();
  assert.equal(task.status.total_downloads, 3);
  assert.equal(task.metadata.item_count, 3);
  assert.ok(state.metadata.title.includes("3 items"));
});

test("single mode downloads only first item", async (t) => {
  const task = new SimulatedDownload({
    mode: "single",
    items: [
      { title: "One", filename: "one.mp4", totalBytes: 1024 },
      { title: "Two", filename: "two.mp4", totalBytes: 2048 },
    ],
  });
  await task.start();
  t.after(() => { task.clear(); });
  assert.equal(task.state, "complete");
  assert.equal(task.status.total_downloads, 1);
  assert.equal(task.metadata.title, "One");
});
