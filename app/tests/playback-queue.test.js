"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { VesperDatabase, hasSqlite } = require("../src/main/library/database");
const { LibraryRepository } = require("../src/main/library/library-repository");
const { createApi } = require("../src/preload/api");

const SRC = path.join(__dirname, "..", "src");

test("playback queue orders a playlist by playlist_index and includes only playable items", { skip: !hasSqlite }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vesper-playback-"));
  const db = new VesperDatabase({ dir });
  try {
    const repo = new LibraryRepository(db);
    const parent = "playlist-parent";
    repo.upsertLibraryItem({ hash: "ep-2", parentHash: parent, url: "file:///ep2.mp4", title: "Episode 2", filename: "/ep2.mp4", playlist_index: 2 });
    repo.upsertLibraryItem({ hash: "ep-1", parentHash: parent, url: "file:///ep1.mp4", title: "Episode 1", filename: "/ep1.mp4", playlist_index: 1 });
    repo.upsertLibraryItem({ hash: "ep-3", parentHash: parent, url: "file:///ep3.mp4", title: "Episode 3", filename: "", playlist_index: 3 });
    const queue = repo.getPlaybackQueue("ep-1");
    assert.deepEqual(queue.map((entry) => entry.hash), ["ep-1", "ep-2"]);
    assert.equal(queue[0].title, "Episode 1");
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a single library item is a one-entry playback queue", { skip: !hasSqlite }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vesper-playback-single-"));
  const db = new VesperDatabase({ dir });
  try {
    const repo = new LibraryRepository(db);
    repo.upsertLibraryItem({ hash: "solo", url: "file:///solo.mp4", title: "Solo", filename: "/solo.mp4" });
    assert.deepEqual(repo.getPlaybackQueue("solo").map((entry) => entry.hash), ["solo"]);
    assert.deepEqual(repo.getPlaybackQueue("missing"), []);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("preload exposes the playback queue on the Vesper IPC namespace", async () => {
  const calls = [];
  const api = createApi({ invoke(channel, ...args) { calls.push([channel, ...args]); return Promise.resolve([]); }, on() {}, sendSync() {} });
  await api.getPlaybackQueue("ep-1");
  assert.deepEqual(calls[0], ["db:getPlaybackQueue", "ep-1"]);
});

test("player wires previous/next, autoplay and keyboard shortcuts", () => {
  const renderer = require("./helpers/renderer-source").rendererSource();
  assert.match(renderer, /id="player-prev"/);
  assert.match(renderer, /id="player-next"/);
  assert.match(renderer, /id="player-autonext"/);
  assert.match(renderer, /getPlaybackQueue\(hash\)/);
  assert.match(renderer, /addEventListener\("ended", \(\) => \{\s*if \(queueState\.autonext\) navigate\(1\);/);
  assert.match(renderer, /key === "n"\) \{\s*event\.preventDefault\(\);\s*navigate\(1\);/);
  assert.match(renderer, /key === "p"\) \{\s*event\.preventDefault\(\);\s*navigate\(-1\);/);
});
