"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { VesperDatabase, hasSqlite } = require("../src/main/database");
const { LibraryRepository } = require("../src/main/library-repository");

function seed(count) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vesper-scale-"));
  const db = new VesperDatabase({ dir });
  const now = new Date().toISOString();
  const insert = db.db.prepare("INSERT INTO playlist(parentHash,hash,configuration,title,url,uploader,createdAt,updatedAt) VALUES(?,?,?,?,?,?,?,?)");
  db.db.transaction(() => {
    for (let index = 0; index < count; index++) {
      insert.run("parent", "hash-" + index, "default-configuration", "Item " + index, "https://example.com/" + index, "Same uploader", now, now);
    }
  })();
  return { dir, db, repo: new LibraryRepository(db) };
}

test("grouped library queries include every item beyond the single-page cap", { skip: !hasSqlite }, () => {
  const { dir, db, repo } = seed(600);
  try {
    const grouped = repo.getLibraryGroupedByPage("default-configuration", "uploader", 1, 10);
    assert.equal(grouped.total_groups, 1);
    assert.equal(grouped.groups[0].count, 600);
    assert.equal(grouped.groups[0].items.length, 600);
    assert.equal(repo.getItemsForGroup("default-configuration", "uploader", "Same uploader").length, 600);
    assert.equal(repo.getAllLibraryItems({ configuration: "default-configuration" }).length, 600);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("grouped tag, playlist and date buckets are not truncated", { skip: !hasSqlite }, () => {
  const { dir, db, repo } = seed(550);
  try {
    const tagId = db.db.prepare("INSERT INTO tags(tag) VALUES(?)").run("bulk").lastInsertRowid;
    const link = db.db.prepare("INSERT INTO tag_links(tagId,libraryId) VALUES(?,?)");
    db.db.transaction(() => {
      for (let index = 0; index < 550; index++) link.run(tagId, "hash-" + index);
    })();
    const byTag = repo.getLibraryGroupedByPage("default-configuration", "tag", 1, 10);
    assert.equal(byTag.groups[0].count, 550);
    const byPlaylist = repo.getLibraryGroupedByPage("default-configuration", "playlist", 1, 10);
    assert.equal(byPlaylist.groups[0].count, 550);
    assert.equal(repo.getItemsForGroup("default-configuration", "tag", "bulk").length, 550);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("legacy tag links appear in list, detail, derived and source-filtered queries", { skip: !hasSqlite }, () => {
  const { dir, db, repo } = seed(3);
  try {
    const tagId = db.db.prepare("INSERT INTO tags(tag) VALUES(?)").run("legacy").lastInsertRowid;
    db.db.prepare("INSERT INTO tag_links(tagId,libraryId) VALUES(?,?)").run(tagId, "hash-1");
    const tagCatId = db.db.prepare("INSERT INTO categories(category) VALUES(?)").run("archive").lastInsertRowid;
    db.db.prepare("INSERT INTO category_links(categoryId,libraryId) VALUES(?,?)").run(tagCatId, "hash-1");
    const detail = repo.getLibraryItem("hash-1");
    assert.deepEqual(detail.tags, ["legacy"]);
    assert.deepEqual(detail.categories, ["archive"]);
    const page = repo.getLibraryByPage({ configuration: "default-configuration", search: "tag:legacy" });
    assert.equal(page.total, 1);
    assert.deepEqual(page.items[0].tags, ["legacy"]);
    db.db.prepare("UPDATE playlist SET source_hash='hash-1' WHERE hash='hash-2'").run();
    const derived = repo.getDerivedItems("hash-1");
    assert.equal(derived.length, 1);
    assert.deepEqual(derived[0].categories, []);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Chinese titles are searchable and multi-token search stays AND-based", { skip: !hasSqlite }, () => {
  const { dir, db, repo } = seed(2);
  try {
    db.db.prepare("UPDATE playlist SET title='中文 纪录片' WHERE hash='hash-0'").run();
    db.db.prepare("UPDATE playlist SET title='中文 教程' WHERE hash='hash-1'").run();
    assert.equal(repo.getLibraryByPage({ search: "纪录片" }).total, 1);
    assert.equal(repo.getLibraryByPage({ search: "中文 教程" }).total, 1);
    assert.equal(repo.getLibraryByPage({ search: "中文" }).total, 2);
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("grouped IPC returns data and the renderer uses the full grouped dataset", () => {
  const fs2 = require("fs");
  const path2 = require("path");
  const ipc = fs2.readFileSync(path2.join(__dirname, "..", "src", "main", "ipc.js"), "utf8");
  const renderer = fs2.readFileSync(path2.join(__dirname, "..", "src", "renderer", "app.js"), "utf8");
  assert.match(ipc, /"db:getLibraryGrouped"[\s\S]*?return result;/);
  assert.match(renderer, /getLibraryGrouped\([\s\S]*?total_items/);
  assert.match(renderer, /q\.groups \|\| window\.LibraryGroups\.groupItems/);
  assert.match(renderer, /groupTotal/);
});

test("renderer guards stale searches and paginates grouped results by groups", () => {
  const renderer = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "app.js"), "utf8");
  assert.match(renderer, /requestId: 0/);
  assert.match(renderer, /const requestId = \+\+state\.lib\.requestId/);
  assert.match(renderer, /if \(requestId !== state\.lib\.requestId\) return/);
  assert.match(renderer, /q\.groupPages/);
  assert.match(renderer, /q\.page >= \(q\.groupPages \|\| 1\)/);
});

test("media-library filters are persisted and restored", () => {
  const renderer = fs.readFileSync(path.join(__dirname, "..", "src", "renderer", "app.js"), "utf8");
  assert.match(renderer, /vesper-library-view/);
  assert.match(renderer, /function saveLibraryViewState/);
  assert.match(renderer, /function restoreLibraryViewState/);
  assert.match(renderer, /restoreLibraryViewState\(\);/);
  assert.match(renderer, /saveLibraryViewState\(\);/);
});

test("library settings IPC returns data while retaining legacy events", () => {
  const ipc = fs.readFileSync(path.join(__dirname, "..", "src", "main", "ipc.js"), "utf8");
  const settingsBlock = ipc.slice(ipc.indexOf('"db:getAllLibrarySettings"'), ipc.indexOf('"db:getLibrarySettingValue"'));
  assert.match(settingsBlock, /db:allLibrarySettingsFetched/);
  assert.match(settingsBlock, /db:allLibrarySettingStateFetched/);
  assert.match(settingsBlock, /return settings;/);
  assert.match(ipc, /db:librarySettingFetched[\s\S]*?return setting \|\| null;/);
  assert.match(ipc, /db:librarySettingSaved[\s\S]*?return result;/);
});

test("library indexes exist for large filtering and sorting", { skip: !hasSqlite }, () => {
  const { dir, db } = seed(1);
  try {
    const names = new Set(db.db.prepare("SELECT name FROM sqlite_master WHERE type='index'").all().map((row) => row.name));
    for (const name of ["idx_playlist_created", "idx_playlist_parent", "idx_playlist_configuration", "idx_playlist_favorite", "idx_tag_links_library", "idx_tag_links_tag", "idx_category_links_library", "idx_category_links_category", "idx_points_playlist", "idx_subtitles_playlist"]) {
      assert.ok(names.has(name), "missing index: " + name);
    }
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
