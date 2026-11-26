"use strict";

// 简单的滑动窗口限流：同一个 key（通常是来源 IP）在 windowMs 内最多 max 次。
function createRateLimiter({ windowMs = 60_000, max = 10, now = () => Date.now() } = {}) {
  const hits = new Map();
  return (key) => {
    const t = now();
    const list = (hits.get(key) || []).filter((value) => t - value < windowMs);
    list.push(t);
    hits.set(key, list);
    if (hits.size > 1000) {
      for (const [k, v] of hits) if (!v.some((value) => t - value < windowMs)) hits.delete(k);
    }
    return list.length <= max;
  };
}

module.exports = { createRateLimiter };