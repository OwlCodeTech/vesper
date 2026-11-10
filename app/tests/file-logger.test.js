"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { FileLogger, createLogger, defaultLogPath, MAX_BYTES } = require("../src/main/file-logger");

test("file logger appends timestamped levels and serializes errors", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vesper-logger-"));
  const file = path.join(dir, "nested", "vesper.log");
  const logger = new FileLogger(file);
  await logger.write("warn", ["guard", { host: "x" }]);
  await logger.write("error", [new Error("boom")]);
  const text = fs.readFileSync(file, "utf8");
  assert.match(text, /\[WARN\] guard \{"host":"x"\}/);
  assert.match(text, /\[ERROR\].*boom/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("file logger rotates oversized files and exposes default path", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vesper-logger-rotate-"));
  const file = path.join(dir, "vesper.log");
  const logger = new FileLogger(file, { maxBytes: 64 });
  await logger.write("info", ["x".repeat(200)]);
  await logger.write("info", ["second"]);
  assert.ok(fs.existsSync(file + ".1"));
  assert.equal(defaultLogPath(dir), path.join(dir, ".vesper", "logs", "vesper.log"));
  assert.ok(MAX_BYTES > 0);
  fs.rmSync(dir, { recursive: true, force: true });
});
