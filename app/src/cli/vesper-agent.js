"use strict";

const { randomUUID } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");
const { parseArgs } = require("node:util");

const usage = [
  "health",
  "preview <url> [--configuration <name>]",
  "submit <url> [--configuration <name>] [--request-id <uuid>]",
  "status <id>",
  "list",
  "wait <id> [--timeout-seconds <seconds>]",
  "subtitle-submit <download-id> [--mode <original|translated|bilingual>] [--output <srt|soft|hard>] [--language <code>]",
  "subtitle-status <id>",
  "subtitle-wait <id> [--timeout-seconds <seconds>]",
  "subtitle-cancel <id>",
];
const terminalStates = new Set(["complete", "error", "canceled", "interrupted", "paused"]);
const downloadsPath = "/api/v1/downloads";
const subtitlesPath = "/api/v1/subtitles";

function fail(code, message, extra) {
  return Object.assign(new Error(message), { code, ...extra });
}

function parseCommand(argv) {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        configuration: { type: "string" },
        "request-id": { type: "string" },
        "timeout-seconds": { type: "string" },
        mode: { type: "string" },
        output: { type: "string" },
        language: { type: "string" },
      },
    });
  } catch {
    throw fail("USAGE", `Use one of ${usage.join(" | ")}.`);
  }
  const { values, positionals } = parsed;
  const [command, target, ...other] = positionals;
  const options = {
    health: [], preview: ["configuration"], submit: ["configuration", "request-id"],
    status: [], list: [], wait: ["timeout-seconds"],
    "subtitle-submit": ["mode", "output", "language"],
    "subtitle-status": [],
    "subtitle-wait": ["timeout-seconds"],
    "subtitle-cancel": [],
  };
  const needsTarget = !["health", "list"].includes(command);
  if (!Object.hasOwn(options, command) || Boolean(target) !== needsTarget || other.length
      || Object.keys(values).some((key) => !options[command].includes(key))) {
    throw fail("USAGE", `Use one of ${usage.join(" | ")}.`);
  }
  return { command, target, values };
}

async function main(argv) {
  if (argv.length === 0 || (argv.length === 1 && ["help", "--help"].includes(argv[0]))) return { commands: usage };
  const { command, target, values } = parseCommand(argv);
  const token = process.env.VESPER_AGENT_API_TOKEN;
  if (!token) throw fail("NOT_CONFIGURED", "Set VESPER_AGENT_API_TOKEN to the token used to start Vesper.");
  const port = process.env.VESPER_AGENT_API_PORT ?? "8787";
  if (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    throw fail("NOT_CONFIGURED", "VESPER_AGENT_API_PORT must be between 1 and 65535.");
  }

  async function request(route, body, timeout = 40_000, method = body ? "POST" : "GET") {
    let response;
    try {
      response = await fetch(`http://127.0.0.1:${Number(port)}${route}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, ...(body && { "Content-Type": "application/json" }) },
        body: body && JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.timeout(timeout),
      });
    } catch (error) {
      if (error.name === "TimeoutError") throw fail("API_TIMEOUT", "The Vesper Agent API did not respond in time.");
      throw fail("API_UNAVAILABLE", "Start Vesper with the Agent API enabled and check the local port.");
    }
    const payload = await response.json().catch(() => null);
    if (!response.ok || !payload || !Object.hasOwn(payload, "data")) {
      throw fail(payload?.error?.code || "BAD_RESPONSE", payload?.error?.message || "Vesper returned an unexpected response.");
    }
    return payload.data;
  }

  async function waitForJob(route, isSuccess, label) {
    const seconds = Number(values["timeout-seconds"] ?? 600);
    if (!Number.isInteger(seconds) || seconds < 1 || seconds > 86_400) {
      throw fail("USAGE", "--timeout-seconds must be an integer between 1 and 86400.");
    }
    const deadline = Date.now() + seconds * 1000;
    let remaining = deadline - Date.now();
    while (remaining > 0) {
      let job;
      try {
        job = await request(route, undefined, Math.min(40_000, remaining));
      } catch (error) {
        if (error.code !== "API_TIMEOUT" || Date.now() < deadline) throw error;
        break;
      }
      if (terminalStates.has(job.state)) {
        if (!isSuccess(job)) process.exitCode = 1;
        return job;
      }
      remaining = deadline - Date.now();
      if (remaining > 0) await delay(Math.min(2000, remaining));
      remaining = deadline - Date.now();
    }
    throw fail("WAIT_TIMEOUT", `The ${label} has not reached a final state. Query the task again later.`, { id: target });
  }

  const jobRoute = downloadsPath + "/" + encodeURIComponent(target);
  const subtitleRoute = subtitlesPath + "/" + encodeURIComponent(target);
  switch (command) {
    case "health": return request("/api/v1/health");
    case "list": return request(downloadsPath);
    case "preview": return request("/api/v1/ytdlp/preview", { url: target, configuration: values.configuration });
    case "submit": {
      const requestId = values["request-id"] ?? randomUUID();
      try {
        return await request(downloadsPath, { url: target, configuration: values.configuration, requestId });
      } catch (error) {
        error.requestId = requestId;
        throw error;
      }
    }
    case "status": return request(jobRoute);
    case "wait": return waitForJob(jobRoute, (job) => job.state === "complete" && Boolean(job.filePath), "download");
    case "subtitle-submit":
      return request(subtitlesPath, { downloadId: target, mode: values.mode, output: values.output, language: values.language });
    case "subtitle-status": return request(subtitleRoute);
    case "subtitle-wait":
      return waitForJob(subtitleRoute, (job) => job.state === "complete" && Boolean(job.result?.subtitlePath), "subtitle task");
    case "subtitle-cancel": return request(subtitleRoute, undefined, 40_000, "DELETE");
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).then(
    (data) => console.log(JSON.stringify({ data }, null, 2)),
    (error) => {
      const { code, message, id, requestId } = error;
      console.log(JSON.stringify({ error: { code: code || "CLIENT_ERROR", message, id, requestId } }, null, 2));
      process.exitCode = 1;
    },
  );
}

module.exports = { main, parseCommand };
