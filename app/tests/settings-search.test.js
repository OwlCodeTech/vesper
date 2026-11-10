"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { matchesSettingQuery } = require("../src/renderer/settings-search");

test("settings search is case-insensitive and supports multiple tokens", () => {
  assert.equal(matchesSettingQuery("Subtitle Index Languages", "subtitle languages"), true);
  assert.equal(matchesSettingQuery("字幕索引语言", "索引 语言"), true);
  assert.equal(matchesSettingQuery("硬件加速", "字幕"), false);
  assert.equal(matchesSettingQuery("任意内容", ""), true);
});
