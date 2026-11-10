"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { formatVttTime, cuesToVtt, dataUrlForVtt } = require("../src/renderer/player-tools");

test("formatVttTime produces WebVTT timestamps", () => {
  assert.equal(formatVttTime(0), "00:00:00.000");
  assert.equal(formatVttTime(3723456), "01:02:03.456");
  assert.equal(formatVttTime(-50), "00:00:00.000");
});

test("cuesToVtt writes valid cues and skips invalid rows", () => {
  const vtt = cuesToVtt([
    { t_ms: 0, end_t_ms: 1500, text: "Hello" },
    { t_ms: "bad", end_t_ms: 2000, text: "ignored" },
    { t_ms: 2000, end_t_ms: 4000, text: "World" },
  ]);
  assert.match(vtt, /^WEBVTT\n\n/);
  assert.match(vtt, /00:00:00\.000 --> 00:00:01\.500\nHello/);
  assert.match(vtt, /00:00:02\.000 --> 00:00:04\.000\nWorld/);
  assert.equal(vtt.includes("ignored"), false);
});

test("cuesToVtt returns an empty document when there are no valid cues", () => {
  assert.equal(cuesToVtt([]), "WEBVTT\n\n");
  assert.equal(cuesToVtt(null), "WEBVTT\n\n");
  assert.ok(dataUrlForVtt([{ t_ms: 0, end_t_ms: 1000, text: "A" }]).startsWith("data:text/vtt"));
});
