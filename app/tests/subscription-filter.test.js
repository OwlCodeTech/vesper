"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { filterSubscriptions } = require("../src/renderer/subscription-filter");

const items = [
  { id: "1", name: "Music", url: "https://example.com/music", configuration: "music", state: "due", isPaused: false },
  { id: "2", name: "Course", url: "https://example.com/course", configuration: "study", state: "uptodate", isPaused: false },
  { id: "3", name: "Paused", url: "https://example.com/paused", state: "due", isPaused: true },
  { id: "4", name: "Stale", url: "https://example.com/stale", state: "stale", isPaused: false },
];

test("subscription filters cover status and paused states", () => {
  assert.equal(filterSubscriptions(items, { filter: "due" }).length, 1);
  assert.equal(filterSubscriptions(items, { filter: "uptodate" }).length, 1);
  assert.equal(filterSubscriptions(items, { filter: "stale" }).length, 1);
  assert.equal(filterSubscriptions(items, { filter: "paused" }).length, 1);
  assert.equal(filterSubscriptions(items, { filter: "all" }).length, 4);
});

test("subscription search matches name, url and configuration", () => {
  assert.equal(filterSubscriptions(items, { search: "music" })[0].id, "1");
  assert.equal(filterSubscriptions(items, { search: "example.com/course" })[0].id, "2");
  assert.equal(filterSubscriptions(items, { search: "study" })[0].id, "2");
  assert.equal(filterSubscriptions(items, { search: "missing" }).length, 0);
});
