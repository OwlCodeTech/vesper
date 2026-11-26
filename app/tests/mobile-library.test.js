"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { DeviceStore, PairingService } = require("../src/main/server/pairing");
const { LocalServerService } = require("../src/main/server/server");

function tempStore() {
  return new DeviceStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "vesper-mobile-")), "api_devices.json"));
}

function sampleLibrary(pages) {
  const calls = [];
  return {
    calls,
    getLibraryByPage(options) {
      calls.push(options);
      const results = pages[options.page] || [];
      return { results, items: results, total_count: 120, total: 120, total_pages: 3, current_page: options.page, pageSize: options.pageSize, hasMore: options.page < 3 };
    },
    getAllTags: () => [],
    getAllCategories: () => [],
    getLibraryItem: (hash) => hash === "missing" ? null : ({ id: 1, hash, title: "Video", filename: path.join(__dirname, "..", "..", "test-media", "sample-5s.mp4"), thumbnail: null }),
    getPlaybackQueue: (hash) => [{ hash, title: "Episode 1", filename: "ep1.mp4", playlist_index: 1, parentHash: "p" }, { hash: hash + "-next", title: "Episode 2", filename: "ep2.mp4", playlist_index: 2, parentHash: "p" }],
    getPointsOfInterestForPlaylist: () => [],
  };
}

test("mobile library API forwards paging, search, sorting and favorites", async () => {
  const store = tempStore();
  const pairing = new PairingService({ deviceStore: store });
  const library = sampleLibrary({ 1: [{ hash: "a" }], 2: [{ hash: "b" }], 3: [{ hash: "c" }] });
  const server = new LocalServerService({ port: 0, deviceStore: store, pairing, services: { library } });
  await server.start();
  try {
    const record = pairing.start("Phone", "Android");
    pairing.approveByCode(record.code);
    const token = pairing.poll(record.pairingId).issuedToken;
    const headers = { Authorization: "Bearer " + token };
    const result = await fetch(server.url("/api/v1/library?page=2&pageSize=20&search=hello&orderBy=title&orderDir=ASC&favorite=1"), { headers }).then((r) => r.json());
    assert.equal(result.data.current_page, 2);
    assert.equal(result.data.total_pages, 3);
    assert.equal(result.data.results[0].hash, "b");
    const options = library.calls[0];
    assert.equal(options.page, 2);
    assert.equal(options.pageSize, 20);
    assert.equal(options.search, "hello");
    assert.equal(options.sort, "title");
    assert.equal(options.direction, "ASC");
    assert.equal(options.filters.favorite, true);
  } finally { await server.stop(); }
});

test("mobile page supports paging, filters and image/audio playback", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "src", "mobile", "index.html"), "utf8");
  for (const id of ["prevPage", "nextPage", "pageInfo", "sort", "favorite", "playerStage", "playerError", "playerTitle"]) {
    assert.ok(html.includes('id="' + id + '"'), "missing mobile control: " + id);
  }
  assert.match(html, /orderBy=/);
  assert.match(html, /favorite=1/);
  assert.match(html, /function mediaKind/);
  assert.match(html, /kind === "audio" \? "audio" : "video"/);
  assert.match(html, /createElement\("img"\)/);
  assert.match(html, /无法播放该文件/);
  assert.match(html, /function mediaUrl\(hash, kind\)/);
  assert.match(html, /\?token=/);
  assert.match(html, /mediaUrl\(item\.hash, "thumbnail"\)/);
  assert.match(html, /mediaUrl\(item\.hash, "stream"\)/);
  assert.match(html, /state\.totalPages/);
  assert.match(html, /search=/);
});

test("mobile media stream accepts a query token while APIs still require the header", async () => {
  const store = tempStore();
  const pairing = new PairingService({ deviceStore: store });
  const library = sampleLibrary({});
  const server = new LocalServerService({ port: 0, deviceStore: store, pairing, services: { library } });
  await server.start();
  try {
    const record = pairing.start("Phone", "Android");
    pairing.approveByCode(record.code);
    const token = pairing.poll(record.pairingId).issuedToken;
    const byQuery = await fetch(server.url("/api/v1/media/a/stream?token=" + encodeURIComponent(token)), { headers: { Range: "bytes=0-9" } });
    assert.equal(byQuery.status, 206);
    assert.equal((await byQuery.arrayBuffer()).byteLength, 10);
    const apiByQuery = await fetch(server.url("/api/v1/library?token=" + encodeURIComponent(token)));
    assert.equal(apiByQuery.status, 401);
    const badToken = await fetch(server.url("/api/v1/media/a/stream?token=wrong"), { headers: { Range: "bytes=0-9" } });
    assert.equal(badToken.status, 401);
  } finally { await server.stop(); }
});

test("mobile playback queue endpoint is authenticated and ordered", async () => {
  const store = tempStore();
  const pairing = new PairingService({ deviceStore: store });
  const library = sampleLibrary({});
  const server = new LocalServerService({ port: 0, deviceStore: store, pairing, services: { library } });
  await server.start();
  try {
    const record = pairing.start("Phone", "Android");
    pairing.approveByCode(record.code);
    const token = pairing.poll(record.pairingId).issuedToken;
    const unauthorized = await fetch(server.url("/api/v1/media/a/queue"));
    assert.equal(unauthorized.status, 401);
    const response = await fetch(server.url("/api/v1/media/a/queue"), { headers: { Authorization: "Bearer " + token } });
    assert.equal(response.status, 200);
    const payload = await response.json();
    assert.deepEqual(payload.data.map((entry) => entry.hash), ["a", "a-next"]);
    assert.equal(payload.data[1].playlist_index, 2);
    assert.equal((await fetch(server.url("/api/v1/media/missing/queue"), { headers: { Authorization: "Bearer " + token } })).status, 404);
  } finally { await server.stop(); }
});

test("mobile player exposes playlist controls and autoplay", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "src", "mobile", "index.html"), "utf8");
  for (const id of ["playerPrev", "playerNext", "playerQueueInfo", "playerAuto", "playerQueueBar"]) {
    assert.ok(html.includes('id="' + id + '"'), "missing mobile queue control: " + id);
  }
  assert.match(html, /\/queue/);
  assert.match(html, /function playQueueItem/);
  assert.match(html, /function navigateQueue/);
  assert.match(html, /addEventListener\("ended"/);
  assert.match(html, /state\.autoNext/);
  assert.match(html, /vesper\.mobile\.autonext/);
});

test("mobile media stream remains authenticated and range-capable", async () => {
  const store = tempStore();
  const pairing = new PairingService({ deviceStore: store });
  const library = sampleLibrary({});
  const server = new LocalServerService({ port: 0, deviceStore: store, pairing, services: { library } });
  await server.start();
  try {
    const record = pairing.start("Phone", "Android");
    pairing.approveByCode(record.code);
    const token = pairing.poll(record.pairingId).issuedToken;
    const auth = { Authorization: "Bearer " + token };
    assert.equal((await fetch(server.url("/api/v1/media/a/stream"))).status, 401);
    const stream = await fetch(server.url("/api/v1/media/a/stream"), { headers: { ...auth, Range: "bytes=0-9" } });
    assert.equal(stream.status, 206);
    assert.equal((await stream.arrayBuffer()).byteLength, 10);
  } finally { await server.stop(); }
});
