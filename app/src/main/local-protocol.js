"use strict";

const fs = require("fs");
const path = require("path");
const { Readable } = require("stream");

function localUrlToPath(url) {
  let candidate = url;
  try {
    if (String(url).startsWith("local://")) {
      const parsed = new URL(url);
      const host = parsed.hostname || "";
      let pathname = decodeURIComponent(parsed.pathname || "");
      if (process.platform === "win32") {
        if (/^[A-Za-z]$/.test(host)) return host.toUpperCase() + ":" + pathname.replace(/\//g, "\\");
        if (/^[A-Za-z]:$/.test(host)) return host.toUpperCase() + pathname.replace(/\//g, "\\");
        candidate = pathname.replace(/^\/([A-Za-z]:)/, "").replace(/\//g, "\\");
        return candidate;
      }
      return (host ? "//" + host : "") + pathname;
    } else {
      const parsed = new URL(url);
      candidate = parsed.pathname + (parsed.hash || "");
    }
  } catch {}
  let decoded = decodeURIComponent(candidate);
  if (process.platform === "win32") {
    decoded = decoded.replace(/^\/([A-Za-z]:)/, "");
    decoded = decoded.replace(/\//g, "\\");
  }
  return decoded;
}

function contentType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return {
    ".mp4": "video/mp4",
    ".m4v": "video/mp4",
    ".webm": "video/webm",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".mkv": "video/x-matroska",
  }[ext] || "application/octet-stream";
}

function parseRange(header, size) {
  if (!header) return null;
  const match = String(header).match(/bytes=(\d*)-(\d*)/);
  if (!match) return null;
  let start = match[1] ? Number(match[1]) : 0;
  let end = match[2] ? Number(match[2]) : size - 1;
  if (!Number.isFinite(start) || start < 0) start = 0;
  if (!Number.isFinite(end) || end >= size) end = size - 1;
  return { start, end, length: end - start + 1, invalid: start > end || start >= size };
}

function createLocalFileResponse(url, request = {}, body = null) {
  const headers = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
    "Access-Control-Allow-Headers": "Range",
    "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges, Content-Type",
    "Cross-Origin-Resource-Policy": "cross-origin",
    "Cache-Control": "no-store",
  };
  if ((request.method || "GET") === "OPTIONS") return new Response(null, { status: 204, headers });
  const filePath = localUrlToPath(url);
  if (!fs.existsSync(filePath)) return new Response("File not found", { status: 404, headers });
  const type = contentType(filePath);
  const size = fs.statSync(filePath).size;
  if ((request.method || "GET") === "HEAD") {
    return new Response(null, { status: 200, headers: { ...headers, "Content-Type": type, "Accept-Ranges": "bytes", "Content-Length": String(size) } });
  }
  const range = parseRange(request.headers?.get?.("Range") ?? request.headers?.Range, size);
  if (range?.invalid) return new Response(null, { status: 416, headers: { ...headers, "Content-Range": "bytes */" + size } });
  if (range) {
    const stream = fs.createReadStream(filePath, { start: range.start, end: range.end, highWaterMark: 256 * 1024 });
    request.signal?.addEventListener?.("abort", () => { if (!stream.destroyed) stream.destroy(); });
    return new Response(body || Readable.toWeb(stream), {
      status: 206,
      headers: { ...headers, "Content-Range": "bytes " + range.start + "-" + range.end + "/" + size, "Accept-Ranges": "bytes", "Content-Length": String(range.length), "Content-Type": type },
    });
  }
  const stream = fs.createReadStream(filePath, { highWaterMark: 256 * 1024 });
  request.signal?.addEventListener?.("abort", () => { if (!stream.destroyed) stream.destroy(); });
  return new Response(body || Readable.toWeb(stream), {
    headers: { ...headers, "Content-Type": type, "Content-Length": String(size), "Accept-Ranges": "bytes" },
  });
}

module.exports = { localUrlToPath, contentType, parseRange, createLocalFileResponse };
