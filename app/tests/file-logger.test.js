"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { FileLogger, createLogger, defaultLogPath, MAX_BYTES } = require("../src/main/diagnostics/file-logger");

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

test("file logger batches concurrent writes and flushes on close", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vesper-logger-batch-"));
  const file = path.join(dir, "vesper.log");
  const logger = new FileLogger(file, { flushDelayMs: 200 });
  const started = Date.now();
  const writes = [];
  for (let index = 0; index < 50; index++) writes.push(logger.write("info", ["line " + index]));
  await Promise.all(writes);
  assert.ok(Date.now() - started < 1500, "batched writes should not serialize one disk operation per line");
  const text = fs.readFileSync(file, "utf8");
  assert.equal((text.match(/line /g) || []).length, 50);
  await logger.write("warn", ["after close test"]);
  await logger.close();
  assert.match(fs.readFileSync(file, "utf8"), /after close test/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("application shutdown flushes the logger queue", () => {
  const index = fs.readFileSync(path.join(__dirname, "..", "src", "main", "index.js"), "utf8");
  assert.match(index, /logger stopped/);
  assert.match(index, /fileLogger\?\.close\?\.\(\)/);
  const beforeQuit = index.slice(index.indexOf('app.on("before-quit"'), index.indexOf('app.on("before-quit"') + 1600);
  assert.ok(beforeQuit.indexOf("logger stopped") < beforeQuit.indexOf("fileLogger?.close?.()"));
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
