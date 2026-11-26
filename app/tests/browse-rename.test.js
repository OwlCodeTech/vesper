"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { AppService } = require("../src/main/platform/app-service");
const { renameMediaFile } = require("../src/main/platform/system");

function fakeDialog(results) {
  return {
    showOpenDialog: async (options) => {
      const result = results.open || { canceled: true, filePaths: [] };
      if (typeof result === "function") return result(options);
      return result;
    },
    showSaveDialog: async () => results.save || { canceled: true },
    showMessageBox: async () => results.message || { response: 0 },
  };
}

test("browseForMediaFiles expands directories like original", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-browse-"));
  const fileA = path.join(dir, "a.mp4");
  const fileB = path.join(dir, "b.txt");
  const nested = path.join(dir, "nested");
  fs.writeFileSync(fileA, "x");
  fs.writeFileSync(fileB, "y");
  fs.mkdirSync(nested);
  const app = new AppService({ dialog: fakeDialog({ open: { canceled: false, filePaths: [fileA, dir] } }), shell: {} });
  const result = await app.browseForMediaFiles();
  assert.equal(result.canceled, false);
  assert.ok(result.filePaths.includes(fileA));
  assert.ok(result.filePaths.includes(fileB));
  assert.equal(result.filePaths.includes(nested), false);
});
test("browseForMediaFiles cancel returns empty paths", async () => {
  const app = new AppService({ dialog: fakeDialog({ open: { canceled: true } }), shell: {} });
  const result = await app.browseForMediaFiles();
  assert.deepEqual(result, { canceled: true, filePaths: [] });
});

test("renameMediaFile preserves extension and returns new path", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-rename-"));
  const source = path.join(dir, "old.mp4");
  fs.writeFileSync(source, "x");
  const renamed = renameMediaFile(source, "new name");
  assert.equal(path.basename(renamed), "new name.mp4");
  assert.ok(fs.existsSync(renamed));
  assert.equal(fs.existsSync(source), false);
  const explicit = renameMediaFile(renamed, "third.mkv");
  assert.equal(path.basename(explicit), "third.mkv");
});
