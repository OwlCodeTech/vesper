"use strict";

const { timingSafeEqual } = require("node:crypto");
const { createServer } = require("node:http");
const { AgentDownloadError, taskIdPattern } = require("../download/agent-downloads");

const host = "127.0.0.1";
const bodyLimit = 16 * 1024;
const downloadsPath = "/api/v1/downloads";
const previewPath = "/api/v1/ytdlp/preview";
const subtitlesPath = "/api/v1/subtitles";

function readAgentPort(value = "8787") {
  if (!/^\d{1,5}$/.test(value) || Number(value) < 1 || Number(value) > 65535) {
    throw new Error("VESPER_AGENT_API_PORT must be between 1 and 65535.");
  }
  return Number(value);
}

function json(response, status, payload) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  response.end(JSON.stringify(payload));
}

async function readJson(request, fields, message) {
  const invalid = () => new AgentDownloadError(400, "BAD_REQUEST", message);
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers["content-type"] || "")) throw invalid();
  const parts = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > bodyLimit) {
      request.resume();
      throw new AgentDownloadError(413, "PAYLOAD_TOO_LARGE", "The request body exceeds 16 KiB.");
    }
    parts.push(chunk);
  }
  let body;
  try { body = JSON.parse(Buffer.concat(parts).toString("utf8")); } catch { throw invalid(); }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw invalid();
  if (Object.keys(body).some((key) => !fields.includes(key))) throw invalid();
  return body;
}

async function readInput(request, allowRequestId) {
  const fields = allowRequestId ? ["url", "configuration", "requestId"] : ["url", "configuration"];
  const body = await readJson(request, fields, "Expected JSON with url and optional configuration and requestId.");
  const configuration = body.configuration;
  if (configuration !== undefined && (typeof configuration !== "string" || !configuration.trim() || configuration.length > 100)) {
    throw new AgentDownloadError(400, "BAD_REQUEST", "Expected JSON with url and optional configuration and requestId.");
  }
  return body;
}

async function readSubtitleInput(request) {
  const body = await readJson(
    request,
    ["downloadId", "mode", "output", "language"],
    "Expected JSON with downloadId and optional mode, output and language.",
  );
  if (typeof body.downloadId !== "string" || !taskIdPattern.test(body.downloadId)) {
    throw new AgentDownloadError(400, "BAD_REQUEST", "downloadId must be a UUID.");
  }
  return body;
}

class AgentServer {
  constructor({ token, port, downloads, subtitles }) {
    if (!/^[A-Za-z0-9_-]{32,128}$/.test(token || "")) {
      throw new Error("VESPER_AGENT_API_TOKEN must be 32–128 URL-safe characters.");
    }
    const expected = Buffer.from("Bearer " + token);
    this.port = port;
    this.server = createServer({ requestTimeout: 30_000 }, async (request, response) => {
      try {
        const supplied = Buffer.from(request.headers.authorization || "");
        if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
          response.setHeader("WWW-Authenticate", "Bearer");
          throw new AgentDownloadError(401, "UNAUTHORIZED", "A valid Vesper Agent API token is required.");
        }
        if (request.headers.host !== `${host}:${this.port}` || !request.url.startsWith("/") || request.url.startsWith("//")) {
          throw new AgentDownloadError(400, "BAD_REQUEST", "Use the local Agent API address.");
        }
        const { pathname } = new URL(request.url, `http://${host}`);
        if (request.method === "GET" && pathname === "/api/v1/health") {
          return json(response, 200, { data: { name: "Vesper", apiVersion: "v1" } });
        }
        if (request.method === "POST" && pathname === previewPath) {
          const data = await downloads.preview(await readInput(request, false));
          return json(response, 200, { data });
        }
        if (request.method === "POST" && pathname === downloadsPath) {
          const { created, job } = downloads.submit(await readInput(request, true));
          return json(response, created ? 202 : 200, { data: job });
        }
        if (request.method === "GET" && pathname === downloadsPath) {
          return json(response, 200, { data: downloads.list() });
        }
        const id = pathname.startsWith(downloadsPath + "/") ? pathname.slice(downloadsPath.length + 1) : "";
        if (request.method === "GET" && taskIdPattern.test(id)) {
          return json(response, 200, { data: downloads.status(id) });
        }
        if (subtitles) {
          if (request.method === "POST" && pathname === subtitlesPath) {
            const { downloadId, mode, output, language } = await readSubtitleInput(request);
            const download = downloads.status(downloadId);
            if (!download) {
              throw new AgentDownloadError(404, "NOT_FOUND", "The download task was not found.");
            }
            if (download.state !== "complete" || !download.filePath) {
              throw new AgentDownloadError(409, "DOWNLOAD_NOT_READY", "The download task must be complete with an available local file.");
            }
            const data = subtitles.submit({ filename: download.filePath, mode, output, language });
            return json(response, 202, { data });
          }
          const subtitleId = pathname.startsWith(subtitlesPath + "/") ? pathname.slice(subtitlesPath.length + 1) : "";
          if ((request.method === "GET" || request.method === "DELETE") && taskIdPattern.test(subtitleId)) {
            const normalizedId = subtitleId.toLowerCase();
            const data = request.method === "DELETE" ? subtitles.cancel(normalizedId) : subtitles.status(normalizedId);
            if (!data) throw new AgentDownloadError(404, "NOT_FOUND", "The subtitle task was not found.");
            return json(response, 200, { data });
          }
        }
        throw new AgentDownloadError(404, "NOT_FOUND", "The API route was not found.");
      } catch (error) {
        if (error instanceof AgentDownloadError || (Number.isInteger(error?.status) && typeof error?.code === "string")) {
          return json(response, error.status, { error: { code: error.code, message: error.message } });
        }
        return json(response, 500, { error: { code: "INTERNAL", message: "Vesper could not complete the request." } });
      }
    });
  }

  start() {
    return new Promise((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(this.port, host, () => {
        this.server.off("error", reject);
        this.port = this.server.address().port;
        resolve(this.port);
      });
    });
  }

  stop() {
    this.server.close();
    this.server.closeAllConnections();
  }
}

module.exports = { AgentServer, readAgentPort };
