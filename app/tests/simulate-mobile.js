"use strict";

// 实机移动端冒烟：启动本地服务、配对、翻页、搜索、收藏筛选、媒体流。
const fs = require("fs");
const os = require("os");
const path = require("path");
const { VesperDatabase } = require("../src/main/library/database");
const { LibraryRepository } = require("../src/main/library/library-repository");
const { DeviceStore, PairingService } = require("../src/main/server/pairing");
const { LocalServerService } = require("../src/main/server/server");

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vesper-mobile-smoke-"));
  const db = new VesperDatabase({ dir: path.join(dir, "storage") });
  const repo = new LibraryRepository(db);
  const now = new Date().toISOString();
  for (let index = 0; index < 120; index++) {
    repo.upsertLibraryItem({
      hash: "mobile-" + index,
      parentHash: "mobile-parent-" + Math.floor(index / 10),
      url: "https://example.com/mobile/" + index,
      title: (index % 2 === 0 ? "Even " : "Odd ") + index,
      filename: "F:/Stacher-Reverse-Project/test-media/sample-5s.mp4",
      uploader: index % 3 === 0 ? "Alpha" : "Beta",
      is_favorite: index % 10 === 0 ? 1 : 0,
      playlist_index: index,
      createdAt: now,
      updatedAt: now,
    });
  }
  const deviceStore = new DeviceStore(path.join(dir, "api_devices.json"));
  const pairing = new PairingService({ deviceStore });
  const server = new LocalServerService({ port: 0, deviceStore, pairing, services: { library: repo }, isLibrarySharingEnabled: () => true });
  await server.start();
  try {
    const record = pairing.start("Smoke Phone", "Android");
    pairing.approveByCode(record.code);
    const token = pairing.poll(record.pairingId).issuedToken;
    const headers = { Authorization: "Bearer " + token };
    const page1 = await fetch(server.url("/api/v1/library?page=1&pageSize=50&orderBy=title&orderDir=ASC"), { headers }).then((r) => r.json());
    const page3 = await fetch(server.url("/api/v1/library?page=3&pageSize=50&orderBy=title&orderDir=ASC"), { headers }).then((r) => r.json());
    const search = await fetch(server.url("/api/v1/library?page=1&pageSize=200&search=" + encodeURIComponent("Even 10")), { headers }).then((r) => r.json());
    const favorites = await fetch(server.url("/api/v1/library?page=1&pageSize=50&favorite=1"), { headers }).then((r) => r.json());
    const stream = await fetch(server.url("/api/v1/media/mobile-0/stream"), { headers: { ...headers, Range: "bytes=0-9" } });
    const report = {
      ok: page1.data.total_count === 120 && page3.data.results.length === 20 && search.data.total_count === 7 && favorites.data.total_count === 12 && stream.status === 206,
      total: page1.data.total_count,
      page1: page1.data.results.length,
      page3: page3.data.results.length,
      totalPages: page1.data.total_pages,
      searchHits: search.data.total_count,
      favoriteHits: favorites.data.total_count,
      streamStatus: stream.status,
      streamBytes: (await stream.arrayBuffer()).byteLength,
    };
    fs.writeFileSync(path.join(__dirname, "..", "..", "reports", "vesper-mobile-library.json"), JSON.stringify(report, null, 2) + "\n");
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) process.exitCode = 1;
  } finally {
    await server.stop();
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
