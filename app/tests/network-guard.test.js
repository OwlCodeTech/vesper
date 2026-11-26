"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  DEFAULT_BLOCKED_DOMAINS,
  hostnameOf,
  isBlockedHost,
  isBlockedUrl,
  createGuardedFetch,
  installMainProcessFetchGuard,
  installSessionGuard,
} = require("../src/main/platform/network-guard");

test("blocks original author domains and their subdomains", () => {
  assert.deepEqual([...DEFAULT_BLOCKED_DOMAINS], ["stacher.io", "patreon.com"]);
  assert.equal(isBlockedHost("stacher.io"), true);
  assert.equal(isBlockedHost("api.stacher.io"), true);
  assert.equal(isBlockedHost("license.stacher.io"), true);
  assert.equal(isBlockedHost("patreon.com"), true);
  assert.equal(isBlockedHost("www.patreon.com"), true);
  assert.equal(isBlockedHost("github.com"), false);
  assert.equal(isBlockedHost("notstacher.io"), false);
  assert.equal(isBlockedUrl("https://api.stacher.io/api/update"), true);
  assert.equal(isBlockedUrl("https://example.com/video"), false);
  assert.equal(isBlockedUrl("not a url"), false);
  assert.equal(hostnameOf("https://API.Stacher.io/x"), "api.stacher.io");
});

test("guarded fetch refuses blocked hosts before reaching the network", async () => {
  const calls = [];
  const events = [];
  const guarded = createGuardedFetch({
    fetchImpl: async (input) => {
      calls.push(String(input));
      return { ok: true };
    },
    onBlocked: (event) => events.push(event),
  });
  await assert.rejects(() => guarded("https://license.stacher.io/license"), (error) => {
    assert.equal(error.code, "ORIGINAL_HOST_BLOCKED");
    assert.equal(error.host, "license.stacher.io");
    return true;
  });
  assert.deepEqual(calls, []);
  assert.equal(events.length, 1);
  const allowed = await guarded("https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest");
  assert.equal(allowed.ok, true);
  assert.deepEqual(calls, ["https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest"]);
});

test("redirects are re-checked before following", async () => {
  const calls = [];
  const guarded = createGuardedFetch({
    fetchImpl: async (input) => {
      calls.push(String(input));
      if (String(input).includes("start.example.com")) {
        return { status: 302, headers: { get: () => "https://api.stacher.io/steal" }, url: String(input) };
      }
      return { status: 200, ok: true, headers: { get: () => null }, url: String(input) };
    },
  });
  await assert.rejects(() => guarded("https://start.example.com/file"), (error) => error.code === "ORIGINAL_HOST_BLOCKED");
  assert.equal(calls.length, 1);

  const follow = createGuardedFetch({
    fetchImpl: async (input) => {
      calls.push(String(input));
      if (String(input).includes("start.example.com")) return { status: 302, headers: { get: () => "https://github.com/file" }, url: String(input) };
      return { status: 200, ok: true, headers: { get: () => null }, url: String(input) };
    },
  });
  const final = await follow("https://start.example.com/file");
  assert.equal(final.status, 200);
  assert.deepEqual(calls.slice(-2), ["https://start.example.com/file", "https://github.com/file"]);
});

test("main process guard patches and restores global fetch", async () => {
  const original = globalThis.fetch;
  const state = installMainProcessFetchGuard({
    fetchImpl: original,
    onBlocked: () => {},
  });
  try {
    assert.notEqual(globalThis.fetch, original);
    await assert.rejects(() => globalThis.fetch("https://patreon.com/stacher"), /Blocked request/);
  } finally {
    state.restore();
  }
  assert.equal(globalThis.fetch, original);
});

test("session guard cancels blocked urls and allows others", () => {
  let listener;
  const session = {
    webRequest: {
      onBeforeRequest(filter, callback) {
        assert.deepEqual(filter, { urls: ["http://*/*", "https://*/*"] });
        listener = callback;
      },
    },
  };
  const events = [];
  const guard = installSessionGuard(session, { onBlocked: (event) => events.push(event) });
  assert.ok(guard);
  let decision;
  listener({ url: "https://changelog.stacher.io/", resourceType: "mainFrame" }, (value) => { decision = value; });
  assert.deepEqual(decision, { cancel: true });
  assert.equal(events[0].host, "changelog.stacher.io");
  listener({ url: "https://example.com/", resourceType: "image" }, (value) => { decision = value; });
  assert.deepEqual(decision, {});
  assert.equal(guard.attempts.length, 1);
});
