"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { groupItems } = require("../src/renderer/library-groups");

test("groups media by uploader, tag and playlist", () => {
  const items = [
    { hash: "a", uploader: "Alice", tags: ["music"], parentHash: "p1" },
    { hash: "b", uploader: "Bob", tags: ["course"], parentHash: "p2" },
    { hash: "c", uploader: "Alice", tags: ["music"], parentHash: "p1" },
  ];
  assert.deepEqual(groupItems(items, "uploader").map((group) => [group.label, group.count]), [["Alice", 2], ["Bob", 1]]);
  assert.deepEqual(groupItems(items, "tag").map((group) => [group.label, group.count]), [["music", 2], ["course", 1]]);
  assert.deepEqual(groupItems(items, "playlist").map((group) => [group.label, group.count]), [["播放列表 p1", 2], ["播放列表 p2", 1]]);
});

test("groups media by created date buckets", () => {
  const now = new Date(2026, 10, 10, 12, 0, 0);
  const items = [
    { hash: "today", createdAt: new Date(2026, 10, 10, 9).toISOString() },
    { hash: "yesterday", createdAt: new Date(2026, 10, 9, 9).toISOString() },
    { hash: "old", createdAt: new Date(2026, 8, 1, 9).toISOString() },
  ];
  const groups = groupItems(items, "createdAt", now);
  assert.equal(groups[0].label, "今天");
  assert.equal(groups[1].label, "昨天");
  assert.equal(groups[2].label, "2026 年 9 月");
});

test("playlist groups prefer readable titles over internal hashes", () => {
  const items = [
    { hash: "a", parentHash: "p1", title: "Episode 1", playlist_title: "Course Playlist" },
    { hash: "b", parentHash: "p1", title: "Episode 2" },
    { hash: "c", parentHash: "p2", title: "Episode 3" },
  ];
  const groups = groupItems(items, "playlist", new Date(), { p2: "Mapped Playlist" });
  assert.equal(groups.find((group) => group.key === "p1").label, "Course Playlist");
  assert.equal(groups.find((group) => group.key === "p2").label, "Mapped Playlist");
});

test("playlist groups fall back to a readable short hash", () => {
  const groups = groupItems([{ hash: "a", parentHash: "1234567890abcdef", title: "Episode" }], "playlist");
  assert.equal(groups[0].label, "播放列表 12345678");
});

test("all standalone media share one independent group", () => {
  const groups = groupItems([
    { hash: "a", parentHash: "a", title: "A" },
    { hash: "b", parentHash: "b", title: "B" },
    { hash: "c", title: "C" },
  ], "playlist");
  assert.equal(groups.length, 1);
  assert.equal(groups[0].label, "独立媒体");
  assert.equal(groups[0].count, 3);
});
