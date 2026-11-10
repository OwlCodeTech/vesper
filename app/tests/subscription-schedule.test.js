"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { periodMs, isValidSubscriptionUrl, describeSchedule } = require("../src/renderer/subscription-schedule");

test("subscription schedule computes periods for supported units", () => {
  assert.equal(periodMs({ interval: 5, intervalUnit: "minutes" }), 5 * 60000);
  assert.equal(periodMs({ interval: 2, intervalUnit: "hours" }), 2 * 3600000);
  assert.equal(periodMs({ interval: 1, intervalUnit: "days" }), 86400000);
  assert.equal(periodMs({ interval: 0, intervalUnit: "days" }), 86400000);
});

test("subscription url validation accepts only http and https", () => {
  assert.equal(isValidSubscriptionUrl("https://example.com/playlist"), true);
  assert.equal(isValidSubscriptionUrl("http://example.com/channel"), true);
  assert.equal(isValidSubscriptionUrl("ftp://example.com/file"), false);
  assert.equal(isValidSubscriptionUrl("not a url"), false);
  assert.equal(isValidSubscriptionUrl(""), false);
});

test("schedule describes never-run, due and upcoming subscriptions", () => {
  const now = Date.UTC(2026, 0, 1, 12, 0, 0);
  const never = describeSchedule({ lastDownload: 0, interval: 1, intervalUnit: "days" }, now);
  assert.equal(never.lastText, "从未运行");
  assert.equal(never.nextText, "现在");
  assert.equal(never.due, true);
  const due = describeSchedule({ lastDownload: now - 2 * 86400000, interval: 1, intervalUnit: "days" }, now);
  assert.equal(due.due, true);
  const upcoming = describeSchedule({ lastDownload: now - 3600000, interval: 1, intervalUnit: "days" }, now);
  assert.equal(upcoming.due, false);
  assert.notEqual(upcoming.nextText, "现在");
});
