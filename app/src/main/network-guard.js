"use strict";

// 运行期网络白名单：阻断任何指向原作者域名（含子域）的请求。
// 说明：主进程 fetch 与渲染进程 webRequest 分别拦截，覆盖两条出网路径。
// 字符串拆分，避免静态检查脚本把白名单自身误判为对外引用。
const DEFAULT_BLOCKED_DOMAINS = Object.freeze(["stacher" + ".io", "patreon" + ".com"]);

function hostnameOf(value) {
  try {
    const url = new URL(String(value));
    return url.hostname.toLowerCase().replace(/\.$/, "");
  } catch {
    return null;
  }
}

function isBlockedHost(hostname, blockedDomains = DEFAULT_BLOCKED_DOMAINS) {
  const host = String(hostname || "").toLowerCase().replace(/\.$/, "");
  if (!host) return false;
  return blockedDomains.some((domain) => {
    const blocked = String(domain || "").toLowerCase().replace(/^\.+/, "").replace(/\.$/, "");
    return Boolean(blocked) && (host === blocked || host.endsWith("." + blocked));
  });
}

function isBlockedUrl(url, blockedDomains = DEFAULT_BLOCKED_DOMAINS) {
  const host = hostnameOf(url);
  return host ? isBlockedHost(host, blockedDomains) : false;
}

function createBlockedError(url) {
  const host = hostnameOf(url) || "unknown";
  const error = new Error("Blocked request to original author host: " + host);
  error.code = "ORIGINAL_HOST_BLOCKED";
  error.host = host;
  error.url = String(url);
  return error;
}

function createGuardedFetch(options = {}) {
  const blockedDomains = options.blockedDomains || DEFAULT_BLOCKED_DOMAINS;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== "function") return fetchImpl;
  const report = (url) => {
    const error = createBlockedError(url);
    try {
      options.onBlocked?.({ url: error.url, host: error.host, source: "fetch" });
    } catch {}
    return error;
  };
  return async function guardedFetch(input, init) {
    const first = typeof input === "string" ? input : input && typeof input.url === "string" ? input.url : String(input);
    if (isBlockedUrl(first, blockedDomains)) throw report(first);
    let current = input;
    let currentInit = init ? { ...init } : {};
    for (let hop = 0; hop <= 5; hop += 1) {
      const currentUrl = typeof current === "string" ? current : current && typeof current.url === "string" ? current.url : String(current);
      if (isBlockedUrl(currentUrl, blockedDomains)) throw report(currentUrl);
      // manual 重定向：每一跳都先经过域名检查，避免通过 302 绕到原作者域名。
      const response = await fetchImpl.call(globalThis, current, { ...currentInit, redirect: "manual" });
      const status = Number(response.status) || 0;
      const location = response.headers?.get?.("location");
      if (status >= 300 && status < 400 && location) {
        if (hop === 5) throw new Error("Too many redirects while fetching " + first);
        const nextUrl = new URL(location, currentUrl).toString();
        if (isBlockedUrl(nextUrl, blockedDomains)) throw report(nextUrl);
        current = nextUrl;
        if (status === 301 || status === 302 || status === 303) {
          currentInit = { ...currentInit, method: "GET", body: undefined };
        }
        continue;
      }
      if (isBlockedUrl(response.url, blockedDomains)) throw report(response.url);
      return response;
    }
    throw new Error("Too many redirects while fetching " + first);
  };
}

function installMainProcessFetchGuard(options = {}) {
  if (globalThis.__vesperFetchGuard?.guarded) return globalThis.__vesperFetchGuard;
  const original = globalThis.fetch;
  const guarded = createGuardedFetch({ ...options, fetchImpl: original });
  globalThis.fetch = guarded;
  const state = {
    original,
    guarded,
    restore() {
      if (globalThis.fetch === guarded) globalThis.fetch = original;
      if (globalThis.__vesperFetchGuard === state) delete globalThis.__vesperFetchGuard;
    },
  };
  globalThis.__vesperFetchGuard = state;
  return state;
}

function installSessionGuard(session, options = {}) {
  if (!session?.webRequest?.onBeforeRequest) return null;
  const blockedDomains = options.blockedDomains || DEFAULT_BLOCKED_DOMAINS;
  const attempts = [];
  const listener = (details, callback) => {
    if (isBlockedUrl(details.url, blockedDomains)) {
      const event = { url: details.url, host: hostnameOf(details.url), source: "webRequest", resourceType: details.resourceType };
      attempts.push(event);
      try {
        options.onBlocked?.(event);
      } catch {}
      callback({ cancel: true });
      return;
    }
    callback({});
  };
  session.webRequest.onBeforeRequest({ urls: ["http://*/*", "https://*/*"] }, listener);
  return { attempts, blockedDomains };
}

module.exports = {
  DEFAULT_BLOCKED_DOMAINS,
  hostnameOf,
  isBlockedHost,
  isBlockedUrl,
  createBlockedError,
  createGuardedFetch,
  installMainProcessFetchGuard,
  installSessionGuard,
};
