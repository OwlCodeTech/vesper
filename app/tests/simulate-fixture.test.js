"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { SimulatedDownload } = require("../src/main/diagnostics/simulator");

test("fixture dir loads json items sorted by playlist_index", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-fixture-"));
  fs.writeFileSync(path.join(dir, "03-third.json"), JSON.stringify({ title: "Third" }));
  fs.writeFileSync(path.join(dir, "01-first.json"), JSON.stringify({ title: "First", playlist_index: 1 }));
  fs.writeFileSync(path.join(dir, "02-second.json"), JSON.stringify({ playlist_index: 2 }));
  fs.writeFileSync(path.join(dir, "_ignore.json"), JSON.stringify({}));
  fs.writeFileSync(path.join(dir, "01-first.png"), "img");
  fs.writeFileSync(path.join(dir, "not-json.txt"), "x");

  const task = new SimulatedDownload({ mode: "playlist", fixtureDir: dir, items: null });
  const downloads = path.join(os.tmpdir(), "downloads-fake");
  const items = task.loadItemsFromFixture(dir, downloads);
  assert.equal(items.length, 3);
  assert.equal(items[0].title, "First");
  assert.equal(items[1].title, "02-second");
  assert.equal(items[2].title, "Third");
  assert.ok(items[0].thumbnail.startsWith("local://"));
  assert.equal(items[1].thumbnail, "NA");
  assert.ok(items.every((item) => item.filename.endsWith(".mp4")));
  assert.ok(items[0].total.endsWith("MiB"));
});

test("single mode slices fixture to first item", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-fixture-single-"));
  fs.writeFileSync(path.join(dir, "a.json"), JSON.stringify({ title: "A" }));
  fs.writeFileSync(path.join(dir, "b.json"), JSON.stringify({ title: "B" }));
  const task = new SimulatedDownload({ mode: "single", fixtureDir: dir, items: null });
  const items = task.loadItemsFromFixture(dir, os.tmpdir());
  assert.equal(items.length, 1);
  assert.equal(items[0].title, "A");
});

test("resolveFixtureDir prefers appPath then cwd, null when missing", () => {
  const task = new SimulatedDownload({ fixtureDir: null, items: [] });
  const missing = task.resolveFixtureDir("F:/definitely-not-here");
  assert.equal(missing, null);
  const cwdDir = path.join(process.cwd(), "faux-db", "faux-data", "echos-of-lumina");
  fs.mkdirSync(cwdDir, { recursive: true });
  const found = task.resolveFixtureDir("F:/definitely-not-here");
  assert.equal(found, cwdDir);
  fs.rmSync(cwdDir, { recursive: true, force: true });
});

test("start logs fixture missing when useFixture requested but no fixture dir", async () => {
  const task = new SimulatedDownload({ fixtureDir: null, items: null, useFixture: true });
  await task.start();
  const state = task.getState();
  assert.equal(task.state, "error");
  assert.ok(state.log.some((line) => line.includes("Fixture data not found")));
});
