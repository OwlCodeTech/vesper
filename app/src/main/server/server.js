"use strict";

const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { parseRange } = require("../platform/local-protocol");
const { createRateLimiter } = require("./rate-limit");

let mimeModule = null;
function lookupMime(filePath) {
  if (!mimeModule) mimeModule = require("mime-types");
  return mimeModule.lookup(filePath) || "application/octet-stream";
}

const DOWNLOAD_ROUTE = /^\/download\/([A-Za-z0-9_-]+)$/;

function localIPv4(interfaces = os.networkInterfaces()) {
  for (const addresses of Object.values(interfaces || {})) {
    for (const address of addresses || []) {
      if (address && address.family === "IPv4" && !address.internal) return address.address;
    }
  }
  return null;
}

class LocalServerService {
  constructor(options = {}) {
    this.port = options.port || 0;
    this.host = options.host || "0.0.0.0";
    this.server = null;
    this.token = options.token || crypto.randomBytes(24).toString("hex");
    this.handlers = new Map();
    this.events = new Set();
    this.shares = new Map();
    this.networkInterfaces = options.networkInterfaces || os.networkInterfaces;
    this._qrCode = options.qrCode || null;
    this.deviceStore = options.deviceStore || null;
    this.pairing = options.pairing || null;
    this.services = options.services || {};
    this.isLibrarySharingEnabled = options.isLibrarySharingEnabled || null;
    this.appVersion = options.appVersion || "0.1.0";
    // 配对接口不需要令牌，按来源 IP 限流，防止枚举或刷请求。
    this.pairLimiter = options.pairLimiter || createRateLimiter({ windowMs: 60_000, max: options.pairRateLimit ?? 10 });
  }

  get qrCode() {
    if (!this._qrCode) this._qrCode = require("qrcode");
    return this._qrCode;
  }

  set qrCode(value) {
    this._qrCode = value;
  }

  on(event, listener) { this.events.add(listener); }
  emit(event, ...args) { for (const listener of this.events) listener(event, ...args); }
  register(channel, handler) { this.handlers.set(channel, handler); }

  authorize(request) { return request.headers.authorization === "Bearer " + this.token; }

  setServices(services) {
    this.services = services || {};
  }

  async readJson(request) {
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
      size += chunk.length;
      if (size > 32 * 1024) throw Object.assign(new Error("Request body too large"), { status: 400, code: "BAD_REQUEST" });
      chunks.push(chunk);
    }
    const text = Buffer.concat(chunks).toString("utf8").trim();
    if (!text) return {};
    try { return JSON.parse(text); } catch { throw Object.assign(new Error("Invalid JSON body"), { status: 400, code: "BAD_REQUEST" }); }
  }

  sendJson(response, status, payload) {
    const body = JSON.stringify(payload);
    response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Content-Length": Buffer.byteLength(body), "Cache-Control": "no-store" });
    response.end(body);
  }

  bearerDevice(request) {
    const header = request.headers.authorization;
    if (typeof header !== "string" || !header.toLowerCase().startsWith("bearer ")) return null;
    const token = header.slice(7).trim();
    return token ? this.deviceStore?.findByToken(token) || null : null;
  }

  async handleApi(url, request, response) {
    const pathname = url.pathname;
    const method = String(request.method || "GET").toUpperCase();
    if (pathname === "/api/v1/meta" && method === "GET") {
      this.sendJson(response, 200, { data: { name: "Vesper", product: "Vesper", apiVersion: "v1", appVersion: this.appVersion || "0.1.0", capabilities: { library: true, mediaStreaming: true, pointsOfInterest: true, rangeRequests: true, pairing: true } } });
      return;
    }
    const remoteAddress = String(request.socket?.remoteAddress || "").replace(/^::ffff:/, "");
    if ((pathname === "/api/v1/auth/pair/lookup" || pathname === "/api/v1/auth/pair/start") && method === "POST" && !this.pairLimiter(remoteAddress || "unknown")) {
      this.sendJson(response, 429, { error: { code: "RATE_LIMITED", message: "Too many pairing requests, try again in a minute" } });
      return;
    }
    if (pathname === "/api/v1/auth/pair/lookup" && method === "POST") {
      const body = await this.readJson(request);
      const code = String(body.code || "").trim();
      if (!/^\d{6}$/.test(code)) { this.sendJson(response, 400, { error: { code: "BAD_REQUEST", message: "A 6-digit pairing code is required" } }); return; }
      const record = this.pairing.findByCode?.(code);
      if (!record) { this.sendJson(response, 404, { error: { code: "NOT_FOUND", message: "No pending pairing for this code" } }); return; }
      this.sendJson(response, 200, { data: { pairingId: record.pairingId, status: record.status, expiresAt: record.expiresAt } });
      return;
    }
    if (pathname === "/api/v1/auth/pair/start" && method === "POST") {
      const body = await this.readJson(request);
      const record = this.pairing.start(body.deviceName, body.deviceModel, { remoteAddress });
      this.sendJson(response, 200, { data: { pairingId: record.pairingId, code: record.code, expiresAt: record.expiresAt } });
      return;
    }
    if (pathname === "/api/v1/auth/pair/poll" && method === "POST") {
      const body = await this.readJson(request);
      if (!body.pairingId) { this.sendJson(response, 400, { error: { code: "BAD_REQUEST", message: "Missing pairingId" } }); return; }
      let record;
      try { record = this.pairing.poll(body.pairingId); } catch (error) { this.sendJson(response, 404, { error: { code: "NOT_FOUND", message: error.message } }); return; }
      if (record.status === "approved" && record.issuedToken) this.sendJson(response, 200, { data: { status: "approved", token: record.issuedToken, deviceId: record.issuedDeviceId } });
      else this.sendJson(response, 200, { data: { status: record.status } });
      return;
    }
    let device = this.bearerDevice(request);
    if (!device && pathname.startsWith("/api/v1/media/")) {
      // <video>/<img> 无法设置 Authorization 头，仅媒体流与缩略图允许查询参数令牌。
      device = this.deviceStore?.findByToken?.(url.searchParams.get("token") || "") || null;
    }
    if (!device) { this.sendJson(response, 401, { error: { code: "UNAUTHORIZED", message: "Missing or invalid bearer token" } }); return; }
    this.deviceStore.touch(device.id);
    if (pathname === "/api/v1/auth/revoke" && method === "POST") {
      this.deviceStore.revoke(device.id);
      this.sendJson(response, 200, { data: { revoked: true } });
      return;
    }
    const libraryPath = pathname.startsWith("/api/v1/library") || pathname.startsWith("/api/v1/media") || pathname === "/api/v1/tags" || pathname === "/api/v1/categories";
    if (libraryPath && this.isLibrarySharingEnabled && !this.isLibrarySharingEnabled()) {
      this.sendJson(response, 403, { error: { code: "LIBRARY_SHARING_DISABLED", message: "Library sharing is disabled in settings" } });
      return;
    }
    const library = this.services?.library;
    if (!library) { this.sendJson(response, 500, { error: { code: "INTERNAL", message: "Library unavailable" } }); return; }
    if (pathname === "/api/v1/library" && method === "GET") {
      const page = Math.max(1, Number.parseInt(url.searchParams.get("page") || "1", 10) || 1);
      const pageSize = Math.min(200, Math.max(1, Number.parseInt(url.searchParams.get("pageSize") || "50", 10) || 50));
      const result = library.getLibraryByPage({
        configuration: url.searchParams.getAll("configuration"),
        page,
        pageSize,
        search: url.searchParams.get("search") || "",
        tags: url.searchParams.getAll("tags"),
        categories: url.searchParams.getAll("categories"),
        sort: url.searchParams.get("orderBy") || "createdAt",
        direction: (url.searchParams.get("orderDir") || "DESC").toUpperCase() === "ASC" ? "ASC" : "DESC",
        filters: { favorite: url.searchParams.get("favorite") === "1" || url.searchParams.get("favorite") === "true" },
      });
      this.sendJson(response, 200, { data: result });
      return;
    }
    if (pathname === "/api/v1/tags" && method === "GET") { this.sendJson(response, 200, { data: library.getAllTags() }); return; }
    if (pathname === "/api/v1/categories" && method === "GET") { this.sendJson(response, 200, { data: library.getAllCategories() }); return; }
    let match = pathname.match(/^\/api\/v1\/library\/([^/]+)$/);
    if (match && method === "GET") {
      const item = library.getLibraryItem(decodeURIComponent(match[1]));
      if (!item) { this.sendJson(response, 404, { error: { code: "NOT_FOUND", message: "Library item not found" } }); return; }
      this.sendJson(response, 200, { data: item });
      return;
    }
    match = pathname.match(/^\/api\/v1\/library\/([^/]+)\/poi$/);
    if (match && method === "GET") {
      const item = library.getLibraryItem(decodeURIComponent(match[1]));
      if (!item) { this.sendJson(response, 404, { error: { code: "NOT_FOUND", message: "Library item not found" } }); return; }
      this.sendJson(response, 200, { data: library.getPointsOfInterestForPlaylist(item.id) });
      return;
    }
    match = pathname.match(/^\/api\/v1\/media\/([^/]+)\/queue$/);
    if (match && method === "GET") {
      const item = library.getLibraryItem(decodeURIComponent(match[1]));
      if (!item) { this.sendJson(response, 404, { error: { code: "NOT_FOUND", message: "Library item not found" } }); return; }
      this.sendJson(response, 200, { data: library.getPlaybackQueue?.(item.hash) || [item] });
      return;
    }
    match = pathname.match(/^\/api\/v1\/media\/([^/]+)\/(stream|thumbnail)$/);
    if (match && method === "GET") {
      const item = library.getLibraryItem(decodeURIComponent(match[1]));
      if (!item) { this.sendJson(response, 404, { error: { code: "NOT_FOUND", message: "Library item not found" } }); return; }
      const filePath = match[2] === "stream" ? item.filename : (item.thumbnail && !/^https?:/i.test(item.thumbnail) ? item.thumbnail : null);
      if (!filePath) { this.sendJson(response, 404, { error: { code: "NOT_FOUND", message: "File unavailable" } }); return; }
      try {
        const stat = await fs.promises.stat(filePath);
        const type = lookupMime(filePath);
        const range = match[2] === "stream" ? parseRange(request.headers.range, stat.size) : null;
        const headers = { "Content-Type": type, "Cache-Control": "no-store", "Accept-Ranges": "bytes" };
        if (match[2] === "stream") headers["Content-Disposition"] = "inline; filename*=UTF-8''" + encodeURIComponent(path.basename(filePath));
        if (range?.invalid) { response.writeHead(416, { ...headers, "Content-Range": "bytes */" + stat.size }); response.end(); return; }
        if (!range) {
          response.writeHead(200, { ...headers, "Content-Length": stat.size });
          if (method === "HEAD") { response.end(); return; }
          fs.createReadStream(filePath).pipe(response);
        } else {
          response.writeHead(206, { ...headers, "Content-Range": "bytes " + range.start + "-" + range.end + "/" + stat.size, "Content-Length": range.length });
          fs.createReadStream(filePath, { start: range.start, end: range.end }).pipe(response);
        }
      } catch {
        this.sendJson(response, 404, { error: { code: "NOT_FOUND", message: "File unavailable" } });
      }
      return;
    }
    this.sendJson(response, 404, { error: { code: "NOT_FOUND", message: "Not found" } });
  }

  async serveMobileIndex(response) {
    const candidates = [
      path.join(__dirname, "..", "..", "mobile", "index.html"),
      path.join(__dirname, "..", "..", "..", "src", "mobile", "index.html"),
    ];
    const file = candidates.find((candidate) => fs.existsSync(candidate));
    if (!file) { this.sendNotFound(response); return; }
    const body = await fs.promises.readFile(file);
    response.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Length": body.length,
      "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'self'; img-src 'self' data:; media-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'",
    });
    response.end(body);
  }

  async start(port) {
    if (this.server) return { port: this.port };
    if (port !== undefined && port !== null) this.port = Number(port) || 0;
    this.server = http.createServer(async (request, response) => {
      try {
        response.setHeader("Access-Control-Allow-Origin", "*");
        response.setHeader("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS");
        response.setHeader("Access-Control-Allow-Headers", "Authorization, Range, Content-Type");
        response.setHeader("Access-Control-Expose-Headers", "Content-Length, Content-Range, Accept-Ranges, Content-Type");
        if (request.method === "OPTIONS") { response.writeHead(204); response.end(); return; }
        const url = new URL(request.url, "http://" + (request.headers.host || "localhost"));
        if (url.pathname === "/health" || url.pathname === "/api/health") {
          response.writeHead(200, { "Content-Type": "application/json" });
          response.end(JSON.stringify({ ok: true }));
          return;
        }
        const shareMatch = url.pathname.match(DOWNLOAD_ROUTE);
        if (shareMatch) { await this.handleDownload(shareMatch[1], request, response); return; }
        if (url.pathname === "/" || url.pathname === "/index.html") { await this.serveMobileIndex(response); return; }
        if (url.pathname.startsWith("/api/v1/")) { await this.handleApi(url, request, response); return; }
        if (!url.pathname.startsWith("/api/")) { this.sendNotFound(response); return; }
        if (!this.authorize(request)) {
          response.writeHead(401, { "Content-Type": "application/json" });
          response.end(JSON.stringify({ error: "unauthorized" }));
          return;
        }
        const handler = this.handlers.get(url.pathname);
        if (!handler) { this.sendNotFound(response); return; }
        const result = await handler(url, request);
        response.writeHead(200, { "Content-Type": "application/json" });
        response.end(JSON.stringify(result));
      } catch (error) {
        this.sendError(response, error);
      }
    });
    await new Promise((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(this.port, this.host, () => {
        const address = this.server.address();
        if (address && typeof address === "object") this.port = address.port;
        resolve();
      });
    });
    return { port: this.port };
  }

  async stop() {
    if (!this.server) return;
    const server = this.server;
    this.server = null;
    await new Promise((resolve) => server.close(() => resolve()));
    this.shares.clear();
  }

  getPort() { return this.port; }
  url(pathname = "") { return "http://" + this.host + ":" + (this.server?.address()?.port || this.port) + pathname; }

  getLocalIPv4() { return localIPv4(this.networkInterfaces()); }
  buildLocalUrl(pathname) { return "http://" + (this.getLocalIPv4() || "localhost") + ":" + this.getPort() + pathname; }
  generateToken(bytes = 16) { return crypto.randomBytes(bytes).toString("base64url"); }

  async shareFile(filePath, options = {}) {
    await this.start();
    const stat = await fs.promises.stat(filePath);
    if (!stat.isFile()) throw new Error("Provided path is not a file");
    const token = this.generateToken();
    const filename = options.filename || path.basename(filePath);
    const mimeType = lookupMime(filePath);
    const createdAt = Date.now();
    const expiresAt = options.expiresInMs && options.expiresInMs > 0 ? createdAt + options.expiresInMs : undefined;
    const record = { token, filePath, filename, mimeType, createdAt, expiresAt, oneShot: Boolean(options.oneShot), hits: 0 };
    this.shares.set(token, record);
    const url = this.buildLocalUrl("/download/" + token);
    const qrDataUrl = await this.qrCode.toDataURL(url, { errorCorrectionLevel: "M", margin: 1, width: 256 });
    return { url, token, qrDataUrl, expiresAt };
  }

  unshare(token) { return this.shares.delete(token); }
  listShares() { return Array.from(this.shares.values()); }

  async handleDownload(token, request, response) {
    const share = this.shares.get(token);
    if (!share) return this.sendGone(response, "Link not found or revoked");
    if (share.expiresAt && Date.now() > share.expiresAt) {
      this.shares.delete(token);
      return this.sendGone(response, "Link expired");
    }
    try { await fs.promises.access(share.filePath, fs.constants.R_OK); }
    catch {
      this.shares.delete(token);
      return this.sendGone(response, "File unavailable");
    }
    this.emit("download", token, share);
    const stat = await fs.promises.stat(share.filePath);
    const range = parseRange(request.headers.range, stat.size);
    const headers = {
      "Content-Type": share.mimeType,
      "Content-Disposition": "attachment; filename*=UTF-8''" + encodeURIComponent(share.filename),
      "Accept-Ranges": "bytes",
      "Cache-Control": "no-store",
    };
    if (range?.invalid) {
      response.writeHead(416, { ...headers, "Content-Range": "bytes */" + stat.size });
      response.end();
      return;
    }
    if (!range) {
      response.writeHead(200, { ...headers, "Content-Length": stat.size });
      if (request.method === "HEAD") { response.end(); return; }
      fs.createReadStream(share.filePath).pipe(response);
    } else {
      response.writeHead(206, { ...headers, "Content-Range": "bytes " + range.start + "-" + range.end + "/" + stat.size, "Content-Length": range.length });
      if (request.method === "HEAD") { response.end(); return; }
      fs.createReadStream(share.filePath, { start: range.start, end: range.end }).pipe(response);
    }
    share.hits += 1;
    if (share.oneShot) this.shares.delete(token);
  }

  sendNotFound(response) { response.writeHead(404, { "Content-Type": "text/plain" }); response.end("Not found"); }
  sendGone(response, message = "Gone") { response.writeHead(410, { "Content-Type": "text/plain" }); response.end(message); }
  sendError(response, error) {
    if (!response.headersSent) response.writeHead(500, { "Content-Type": "text/plain" });
    response.end("Server error");
  }
}

module.exports = { LocalServerService, localIPv4, DOWNLOAD_ROUTE };
