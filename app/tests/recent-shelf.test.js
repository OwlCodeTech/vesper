"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { pickRecent } = require("../src/renderer/recent-shelf");

test("pickRecent sorts by creation time and limits the result", () => {
  const items = [
    { hash: "a", createdAt: "2026-01-01T00:00:00Z" },
    { hash: "c", createdAt: "2026-03-01T00:00:00Z" },
    { hash: "b", createdAt: "2026-02-01T00:00:00Z" },
  ];
  assert.deepEqual(pickRecent(items, 2).map((item) => item.hash), ["c", "b"]);
});

test("pickRecent tolerates snake_case dates, missing dates and invalid input", () => {
  const items = [
    { hash: "old", created_at: "2025-01-01T00:00:00Z" },
    { hash: "unknown" },
    { hash: "new", createdAt: "2026-01-01T00:00:00Z" },
  ];
  assert.deepEqual(pickRecent(items, 3).map((item) => item.hash), ["new", "old", "unknown"]);
  assert.deepEqual(pickRecent(null), []);
  assert.deepEqual(pickRecent(items, 0), []);
});
