"use strict";

// 极简状态容器：get() 读取，set(patch) 浅合并，subscribe(selector, fn) 只在所选值变化时通知。
(function () {
function createStore(initial = {}) {
  let current = { ...initial };
  const listeners = new Set();

  function get() { return current; }

  function set(patch) {
    const next = typeof patch === "function" ? patch(current) : patch;
    if (!next || typeof next !== "object") return current;
    const previous = current;
    current = { ...current, ...next };
    for (const listener of [...listeners]) {
      let before, after;
      try { before = listener.selector(previous); after = listener.selector(current); }
      catch (error) { reportError(error); continue; }
      if (Object.is(before, after)) continue;
      try { listener.fn(after, before); } catch (error) { reportError(error); }
    }
    return current;
  }

  function subscribe(selector, fn) {
    if (typeof selector !== "function") throw new TypeError("selector must be a function");
    if (typeof fn !== "function") throw new TypeError("listener must be a function");
    const listener = { selector, fn };
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  return { get, set, subscribe };
}

// 单个订阅者出错不影响其他订阅者。
function reportError(error) {
  if (typeof console !== "undefined") console.error("[store]", error);
}

if (typeof module !== "undefined" && module.exports) module.exports = { createStore };
if (typeof window !== "undefined") window.VesperStore = { createStore, app: createStore({ view: "downloads" }) };
})();