"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { walkMediaFiles, scoreMatch, findBestMatch } = require("../src/main/library/relocation");
const { VesperDatabase } = require("../src/main/library/database");
const { LibraryRepository } = require("../src/main/library/library-repository");

function tempDir() { return fs.mkdtempSync(path.join(os.tmpdir(), "stacher-relocate-")); }

test("walkMediaFiles finds media recursively and skips unrelated files", () => {
  const root = tempDir();
  fs.mkdirSync(path.join(root, "nested"), { recursive: true });
  fs.writeFileSync(path.join(root, "a.mp4"), "x");
  fs.writeFileSync(path.join(root, "nested", "b.mp3"), "x");
  fs.writeFileSync(path.join(root, "notes.txt"), "x");
  const files = walkMediaFiles(root);
  assert.deepEqual(files.map((f) => f.name).sort(), ["a.mp4", "b.mp3"]);
});

test("scoreMatch prefers same name and size", () => {
  const item = { filename: "/old/a.mp4", file_size: 100 };
  assert.ok(scoreMatch(item, { name: "a.mp4", size: 100 }) > scoreMatch(item, { name: "a.mp4", size: 200 }));
  assert.equal(scoreMatch(item, { name: "b.mp4", size: 100 }), -Infinity);
});

test("findBestMatch marks two equal-score candidates as ambiguous", () => {
  const item = { filename: "/old/a.mp4", file_size: 100 };
  const result = findBestMatch(item, [{ name: "a.mp4", size: 100, path: "/x/a.mp4" }, { name: "a.mp4", size: 100, path: "/y/a.mp4" }]);
  assert.equal(result.ambiguous, true);
  assert.equal(result.candidates.length, 2);
});

test("library only auto-applies unique matches", () => {
  const dir = tempDir();
  const db = new VesperDatabase({ dir: path.join(dir, "db") });
  try {
    const repo = new LibraryRepository(db);
    repo.upsertLibraryItem({ hash: "m1", url: "file:///gone/a.mp4", title: "A", filename: path.join(dir, "gone", "a.mp4"), file_size: 4 });
    repo.upsertLibraryItem({ hash: "m2", url: "file:///gone/b.mp4", title: "B", filename: path.join(dir, "gone", "b.mp4"), file_size: 4 });
    repo.updateLibraryItem({ hash: "m1", file_missing: 1 });
    repo.updateLibraryItem({ hash: "m2", file_missing: 1 });
    fs.mkdirSync(path.join(dir, "found"));
    fs.writeFileSync(path.join(dir, "found", "a.mp4"), "abcd");
    fs.writeFileSync(path.join(dir, "found", "b.mp4"), "abcd");
    const matches = repo.findMissingFiles(path.join(dir, "found"));
    const applied = repo.applyRelocationMatches(matches);
    assert.equal(applied.applied.length, 2);
    assert.equal(repo.getLibraryItem("m1").file_missing, 0);
    assert.ok(repo.getLibraryItem("m1").filename.endsWith(path.join("found", "a.mp4")));
  } finally { db.close(); }
});
