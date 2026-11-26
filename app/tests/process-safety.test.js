"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("events");
const { isBrokenPipe, installPipeErrorHandlers, guardConsole } = require("../src/main/platform/process-safety");

test("broken pipe errors are detected without hiding other failures", () => {
  assert.equal(isBrokenPipe(Object.assign(new Error("broken pipe"), { code: "EPIPE" })), true);
  assert.equal(isBrokenPipe(new Error("write EPIPE")), true);
  assert.equal(isBrokenPipe(new Error("database failed")), false);
});

test("stream error listeners absorb EPIPE and preserve other errors", () => {
  const stream = new EventEmitter();
  installPipeErrorHandlers([stream]);
  assert.doesNotThrow(() => stream.emit("error", Object.assign(new Error("gone"), { code: "EPIPE" })));
  assert.throws(() => stream.emit("error", new Error("real failure")), /real failure/);
});

test("console guards survive closed pipes and still print normal logs", () => {
  const calls = [];
  const fake = {
    log: (...args) => { calls.push(args); throw Object.assign(new Error("write EPIPE"), { code: "EPIPE" }); },
  };
  guardConsole(fake);
  assert.doesNotThrow(() => fake.log("hello"));
  assert.equal(calls.length, 1);
});
