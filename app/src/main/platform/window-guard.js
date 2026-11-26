"use strict";

// 所有窗口：禁止页面内跳转和新开窗口。http(s) 链接交给系统浏览器（仍经过外链黑名单）。
function isAppPage(url) {
  return typeof url === "string" && url.startsWith("file://") && /\/renderer\/index\.html(\?|#|$)/.test(url.replace(/\\/g, "/"));
}

function isWebUrl(url) {
  return typeof url === "string" && /^https?:\/\//i.test(url);
}

function guardWebContents(contents, { openExternal } = {}) {
  if (!contents || contents.__vesperGuarded) return;
  contents.__vesperGuarded = true;
  contents.setWindowOpenHandler?.(({ url }) => {
    if (isWebUrl(url)) Promise.resolve(openExternal?.(url)).catch(() => {});
    return { action: "deny" };
  });
  const block = (event, url) => {
    if (isAppPage(url)) return;
    event.preventDefault();
    if (isWebUrl(url)) Promise.resolve(openExternal?.(url)).catch(() => {});
  };
  contents.on?.("will-navigate", block);
  contents.on?.("will-redirect", block);
  contents.on?.("will-attach-webview", (event) => event.preventDefault());
}

function installWindowGuard(app, options = {}) {
  app.on("web-contents-created", (_event, contents) => guardWebContents(contents, options));
}

module.exports = { guardWebContents, installWindowGuard, isAppPage };