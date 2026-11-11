"use strict";

// 高频推送（下载进度、媒体处理进度）的合并分发：同一 key 在一帧内只保留最后一次，下一帧统一处理。
(function () {
function createBatcher(flush, schedule) {
  const pending = new Map();
  let scheduled = false;
  const scheduleFrame = schedule || ((fn) => (typeof requestAnimationFrame === "function" ? requestAnimationFrame(fn) : setTimeout(fn, 16)));

  function run() {
    scheduled = false;
    const batch = new Map(pending);
    pending.clear();
    try { flush(batch); } catch (error) { if (typeof console !== "undefined") console.error("[batcher]", error); }
  }

  function push(key, value) {
    if (key === null || key === undefined || key === "") return;
    pending.set(key, value);
    if (scheduled) return;
    scheduled = true;
    scheduleFrame(run);
  }

  return { push, size: () => pending.size };
}

if (typeof module !== "undefined" && module.exports) module.exports = { createBatcher };
if (typeof window !== "undefined") window.VesperEvents = { createBatcher };
})();