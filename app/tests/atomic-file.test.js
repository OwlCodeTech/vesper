"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { atomicWriteFile, readJsonFile, writeJsonFile } = require("../src/main/storage/atomic-file");

test("atomic writes leave no temporary files and preserve valid JSON", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vesper-atomic-"));
  const file = path.join(dir, "nested", "data.json");
  writeJsonFile(file, { a: 1 }, { pretty: true, trailingNewline: true });
  assert.deepEqual(readJsonFile(file, null), { a: 1 });
  assert.equal(fs.readdirSync(path.dirname(file)).some((name) => name.includes(".tmp-")), false);
  atomicWriteFile(file, "plain", { encoding: "utf8" });
  assert.equal(fs.readFileSync(file, "utf8"), "plain");
  fs.rmSync(dir, { recursive: true, force: true });
});

test("corrupt or missing JSON returns the fallback", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vesper-atomic-bad-"));
  const file = path.join(dir, "bad.json");
  fs.writeFileSync(file, "{broken");
  assert.deepEqual(readJsonFile(file, { safe: true }), { safe: true });
  assert.deepEqual(readJsonFile(path.join(dir, "missing.json"), []), []);
  fs.rmSync(dir, { recursive: true, force: true });
});
