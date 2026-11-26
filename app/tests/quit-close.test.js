"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { AppService } = require("../src/main/platform/app-service");

function fakeQueue(tasks) {
  return {
    downloadQueue: tasks,
    getQueueLength: () => tasks.length,
    cancelAllDownloads() { this.canceled = true; },
  };
}

test("quit with active downloads asks for confirmation and cancels", async () => {
  const answers = [];
  let quit = false;
  const app = new AppService({
    dialog: { showMessageBox: async (options) => { answers.push(options); return { response: 0 }; } },
    queue: fakeQueue([{ state: "downloading" }]),
    app: { quit() { quit = true; } },
    browserWindows: { getFocusedWindow: () => null, getAllWindows: () => [] },
  });
  const result = await app.quit();
  assert.equal(result.ok, true);
  assert.equal(answers.length, 1);
  assert.equal(answers[0].title, "Quit Vesper");
  assert.deepEqual(answers[0].buttons, ["Yes", "No"]);
  assert.ok(answers[0].message.includes("Downloads are in progress"));
  assert.equal(app.queue.canceled, true);
  assert.equal(quit, true);
});

test("quit with user declining is canceled", async () => {
  let quit = false;
  const app = new AppService({
    dialog: { showMessageBox: async () => ({ response: 1 }) },
    queue: fakeQueue([{ state: "downloading" }]),
    app: { quit() { quit = true; } },
    browserWindows: { getFocusedWindow: () => null, getAllWindows: () => [] },
  });
  const result = await app.quit();
  assert.deepEqual(result, { canceled: true });
  assert.equal(quit, false);
});

test("quit with no active downloads skips confirmation", async () => {
  const answers = [];
  let quit = false;
  const app = new AppService({
    dialog: { showMessageBox: async (options) => { answers.push(options); return { response: 0 }; } },
    queue: fakeQueue([{ state: "complete" }]),
    app: { quit() { quit = true; } },
    browserWindows: { getFocusedWindow: () => null, getAllWindows: () => [] },
  });
  const result = await app.quit();
  assert.equal(result.ok, true);
  assert.equal(answers.length, 0);
  assert.equal(quit, true);
});

test("close with focused aux window closes it; main window falls through to quit", async () => {
  const closed = [];
  const main = { close() { closed.push("main"); } };
  const aux = { close() { closed.push("aux"); } };
  const app = new AppService({
    dialog: {},
    queue: fakeQueue([]),
    app: { quit() { closed.push("app.quit"); } },
    browserWindows: { getFocusedWindow: () => aux, getAllWindows: () => [main, aux] },
  });
  const auxResult = app.close();
  assert.deepEqual(auxResult, { closed: true });
  assert.deepEqual(closed, ["aux"]);

  const app2 = new AppService({
    dialog: { showMessageBox: async () => ({ response: 0 }) },
    queue: fakeQueue([]),
    app: { quit() { closed.push("app.quit"); } },
    browserWindows: { getFocusedWindow: () => main, getAllWindows: () => [main, aux] },
  });
  await app2.close();
  assert.ok(closed.includes("app.quit"));
});
