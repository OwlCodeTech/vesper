"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { matchUrlRule } = require("../src/renderer/url-rules");
const { VesperDatabase } = require("../src/main/library/database");
const { LibraryRepository } = require("../src/main/library/library-repository");

test("matchUrlRule selects matching config by priority and handles substring/regex/disabled rules", () => {
  const rules = [
    { id: 1, label: "Disabled", pattern: "bilibili.com", is_regex: 0, configuration_name: "wrong", enabled: 0, order_index: 0 },
    { id: 2, label: "Broken Regex", pattern: "[invalid(", is_regex: 1, configuration_name: "broken", enabled: 1, order_index: 1 },
    { id: 3, label: "B 站", pattern: "bilibili.com", is_regex: 0, configuration_name: "配置B", enabled: 1, order_index: 2 },
    { id: 4, label: "YT Regex", pattern: "^https://(www\\.)?youtube\\.com/watch", is_regex: 1, configuration_name: "yt-4k", enabled: 1, order_index: 3 },
  ];

  const bili = matchUrlRule("https://www.bilibili.com/video/BV1xx411c7mD", rules, ["default-configuration", "配置B", "yt-4k"]);
  assert.equal(bili?.configuration_name, "配置B");

  const yt = matchUrlRule("https://youtube.com/watch?v=abc123", rules, ["default-configuration", "配置B", "yt-4k"]);
  assert.equal(yt?.configuration_name, "yt-4k");

  const missingConfig = matchUrlRule("https://youtube.com/watch?v=abc123", rules, ["default-configuration"]);
  assert.equal(missingConfig, null);
});

test("URL detection patterns persist, reorder, and drive matchUrlRule", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vesper-url-rules-"));
  const db = new VesperDatabase({ dir });
  try {
    const repo = new LibraryRepository(db);
    const idA = repo.saveURLDetectionPattern({ label: "通用视频", pattern: "example.com", is_regex: false, configuration_name: "cfg-a", enabled: true, order_index: 0 });
    const idB = repo.saveURLDetectionPattern({ label: "高清子路径", pattern: "example.com/hd", is_regex: false, configuration_name: "cfg-b", enabled: true, order_index: 1 });
    assert.equal(matchUrlRule("https://example.com/hd/1", repo.getAllURLDetectionPatterns())?.configuration_name, "cfg-a");

    repo.reorderURLDetectionPatterns([idB, idA]);
    assert.equal(matchUrlRule("https://example.com/hd/1", repo.getAllURLDetectionPatterns())?.configuration_name, "cfg-b");

    repo.deleteURLDetectionPattern(idB);
    assert.equal(repo.getAllURLDetectionPatterns().length, 1);
  } finally {
    db.close();
  }
});
