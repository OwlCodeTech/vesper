"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { VesperDatabase } = require("../src/main/library/database");
const { LibraryRepository } = require("../src/main/library/library-repository");

function openRepository() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-source-"));
  const db = new VesperDatabase({ dir });
  return { db, repo: new LibraryRepository(db) };
}

test("existing database gains source columns through migration", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-migrate-"));
  const first = new VesperDatabase({ dir });
  const columns = first.db.prepare("PRAGMA table_info(playlist)").all().map((column) => column.name);
  assert.ok(columns.includes("source_hash"));
  assert.ok(columns.includes("derived_type"));
  assert.ok(columns.includes("derived_params"));
  assert.ok(columns.includes("generated_at"));
  first.close();
  // 再次打开不应报错（幂等迁移）
  const second = new VesperDatabase({ dir });
  second.close();
});

test("derived media records its source hash and parameters", () => {
  const { db, repo } = openRepository();
  try {
    repo.upsertLibraryItem({ hash: "parent", url: "file:///source.mp4", title: "Source", filename: "/source.mp4" });
    repo.upsertLibraryItem({
      hash: "derived", url: "file:///derived.mp4", title: "Derived", filename: "/derived.mp4",
      source_hash: "parent", derived_type: "trim", derived_params: { startTime: 1, endTime: 2 }, generated_at: "2026-11-07T00:00:00.000Z",
    });
    const row = repo.getLibraryItem("derived");
    assert.equal(row.source_hash, "parent");
    assert.equal(row.derived_type, "trim");
    assert.deepEqual(row.derived_params, { startTime: 1, endTime: 2 });
    assert.equal(row.generated_at, "2026-11-07T00:00:00.000Z");
  } finally { db.close(); }
});

test("relocateFile updates the path and clears the missing flag", () => {
  const { db, repo } = openRepository();
  try {
    repo.upsertLibraryItem({ hash: "moved", url: "file:///old.mp4", title: "Moved", filename: "/old.mp4" });
    repo.updateLibraryItem({ hash: "moved", file_missing: 1 });
    const updated = repo.relocateFile("moved", "/new/location.mp4");
    assert.equal(updated.filename, "/new/location.mp4");
    assert.equal(updated.file_missing, 0);
    assert.equal(updated.title, "Moved");
  } finally { db.close(); }
});

test("derived items can be listed by source hash", () => {
  const { db, repo } = openRepository();
  try {
    repo.upsertLibraryItem({ hash: "src", url: "file:///src.mp4", title: "Source", filename: "/src.mp4" });
    repo.upsertLibraryItem({ hash: "d1", url: "file:///d1.mp4", title: "D1", filename: "/d1.mp4", source_hash: "src", derived_type: "trim", generated_at: "2026-01-01" });
    repo.upsertLibraryItem({ hash: "d2", url: "file:///d2.mp4", title: "D2", filename: "/d2.mp4", source_hash: "src", derived_type: "gif", generated_at: "2026-02-01" });
    const items = repo.getDerivedItems("src");
    assert.equal(items.length, 2);
    assert.equal(items[0].hash, "d2");
  } finally { db.close(); }
});

test("bulk update and remove work on multiple hashes", () => {
  const { db, repo } = openRepository();
  try {
    repo.upsertLibraryItem({ hash: "a", url: "file:///a.mp4", title: "A", filename: "/a.mp4" });
    repo.upsertLibraryItem({ hash: "b", url: "file:///b.mp4", title: "B", filename: "/b.mp4" });
    const updated = repo.updateManyItems([{ hash: "a", is_favorite: 1 }, { hash: "b", is_favorite: 1 }]);
    assert.equal(updated.length, 2);
    assert.equal(repo.getLibraryItem("a").is_favorite, 1);
    assert.equal(repo.removeManyByHash(["a", "b"]), 2);
    assert.equal(repo.getLibraryItem("a"), null);
  } finally { db.close(); }
});

test("bulk tag append preserves existing values and replace mode clears them", () => {
  const { db, repo } = openRepository();
  try {
    repo.upsertLibraryItem({ hash: "t1", url: "file:///t1.mp4", title: "T1", filename: "/t1.mp4", tags: ["old"], categories: ["oldcat"] });
    repo.upsertLibraryItem({ hash: "t2", url: "file:///t2.mp4", title: "T2", filename: "/t2.mp4", tags: ["keep"], categories: ["keepcat"] });
    repo.addManyTags(["t1", "t2"], { tags: ["new"], categories: ["newcat"], mode: "append" });
    assert.deepEqual(repo.getLibraryItem("t1").tags.sort(), ["new", "old"]);
    assert.deepEqual(repo.getLibraryItem("t2").tags.sort(), ["keep", "new"]);
    repo.addManyTags(["t1"], { tags: ["only"], categories: ["onlycat"], mode: "replace" });
    assert.deepEqual(repo.getLibraryItem("t1").tags, ["only"]);
    assert.deepEqual(repo.getLibraryItem("t1").categories, ["onlycat"]);
  } finally { db.close(); }
});
