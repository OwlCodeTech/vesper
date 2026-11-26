"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { SubscriptionStore } = require("../src/main/subscriptions/subscriptions");

test("subscription due polling matches original 5-minute cadence semantics", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-sub-due-"));
  const store = new SubscriptionStore(dir, { intervalMs: 40 });
  store.add({ id: "due-1", url: "https://example.com/a", name: "A", interval: 1, intervalUnit: "days", lastDownload: 0, isPaused: false });
  store.add({ id: "paused-1", url: "https://example.com/b", name: "B", interval: 1, intervalUnit: "days", lastDownload: 0, isPaused: true });
  store.add({ id: "fresh-1", url: "https://example.com/c", name: "C", interval: 1, intervalUnit: "days", lastDownload: Date.now(), isPaused: false });

  const batches = [];
  const assert_handle = store.start((items) => batches.push(items.map((i) => i.id)));
  await new Promise((resolve) => setTimeout(resolve, 120));
  store.stop();
  assert.equal(store.isRunning(), false);
  assert.equal(batches.length > 0, true);
  for (const batch of batches) {
    assert.ok(batch.includes("due-1"));
    assert.ok(!batch.includes("paused-1"));
    assert.ok(!batch.includes("fresh-1"));
  }
});

test("subscription:get broadcast uses due classification", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-sub-get-"));
  const store = new SubscriptionStore(dir);
  store.add({ id: "x", url: "https://example.com", name: "X", interval: 1, intervalUnit: "minutes", lastDownload: 0, isPaused: false });
  const all = store.all();
  assert.equal(all[0].state, "due");
  const fresh = store.all(Date.now());
  store.update({ id: "x", url: "https://example.com", name: "X", interval: 1, intervalUnit: "minutes", lastDownload: Date.now(), isPaused: false });
  const refreshed = store.all();
  assert.equal(refreshed[0].state, "uptodate");
});


test("subscription import/export dialogs match original behavior", async () => {
  const fs = require("fs");
  const os = require("os");
  const path = require("path");
  const { SubscriptionStore } = require("../src/main/subscriptions/subscriptions");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-sub-dialog-"));
  const store = new SubscriptionStore(dir);
  store.add({ id: "s1", url: "https://example.com/a", name: "A", interval: 1, intervalUnit: "days", lastDownload: Date.now(), isPaused: false });

  const exportTarget = path.join(dir, "exported.json");
  const saveCalls = [];
  const exported = await store.exportWithDialog({
    showSaveDialog: async (options) => { saveCalls.push(options); return { canceled: false, filePath: exportTarget }; },
  });
  assert.deepEqual(saveCalls[0], { title: "Export Subscriptions", defaultPath: "Vesper_Exported_Subscriptions.json" });
  assert.equal(exported.canceled, false);
  assert.equal(JSON.parse(fs.readFileSync(exportTarget, "utf8")).length, 1);

  const canceled = await store.exportWithDialog({ showSaveDialog: async () => ({ canceled: true }) });
  assert.deepEqual(canceled, { canceled: true });

  const invalid = path.join(dir, "invalid.json");
  fs.writeFileSync(invalid, JSON.stringify([{ id: "bad" }]));
  const errors = [];
  const imported = await store.importWithDialog({
    showOpenDialog: async (options) => ({ canceled: false, filePaths: [invalid] }),
    showErrorBox: (...args) => errors.push(args),
  });
  assert.equal(imported.error, "Invalid subscriptions file");
  assert.equal(errors[0][0], "Error Importing Subscriptions");
  assert.equal(store.all().length, 1);
});

test("subscription store rejects invalid urls, intervals and units", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stacher-sub-validate-"));
  const store = new SubscriptionStore(dir);
  const base = { id: "v1", name: "Valid", url: "https://example.com/a", interval: 1, intervalUnit: "days" };
  assert.throws(() => store.add({ ...base, url: "ftp://example.com/a" }), /http/);
  assert.throws(() => store.add({ ...base, url: "not a url" }), /http/);
  assert.throws(() => store.add({ ...base, interval: 0 }), /positive/);
  assert.throws(() => store.add({ ...base, intervalUnit: "weeks" }), /unit/);
  store.add(base);
  assert.throws(() => store.update({ ...base, url: "javascript:alert(1)" }), /http/);
});
