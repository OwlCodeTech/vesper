"use strict";

// window.API 的统一调用入口：
// - 新通道返回 { ok, data, error }，这里拆开：成功返回 data，失败抛出带 code/hint 的 Error；
// - 旧通道返回值原样透传；
// - 调用异常统一去掉 Electron 前缀，交给 onError（默认弹出提示）。
(function () {
function createApi({ target, cleanError, onError } = {}) {
  const clean = cleanError || ((error) => String(error?.message || error || ""));

  function unwrap(result) {
    if (!result || typeof result !== "object" || typeof result.ok !== "boolean" || !("data" in result || "error" in result)) return result;
    if (result.ok) return result.data;
    const info = result.error || {};
    const error = new Error(info.message || info.code || "操作失败");
    error.code = info.code || "INTERNAL";
    error.hint = info.hint || "";
    throw error;
  }

  async function call(method, ...args) {
    const api = typeof target === "function" ? target() : target;
    if (!api || typeof api[method] !== "function") throw new Error("界面接口不存在：" + method);
    try {
      return unwrap(await api[method](...args));
    } catch (error) {
      const message = clean(error);
      const wrapped = error instanceof Error ? error : new Error(message);
      wrapped.message = message;
      if (onError) { try { onError(wrapped, method); } catch {} }
      throw wrapped;
    }
  }

  // 失败时返回 fallback，不抛出；适合加载列表等可以降级的场景。
  async function tryCall(method, fallback, ...args) {
    try { return await call(method, ...args); } catch { return fallback; }
  }

  return { call, tryCall, unwrap };
}

if (typeof module !== "undefined" && module.exports) module.exports = { createApi };
if (typeof window !== "undefined") {
  window.VesperApi = createApi({
    target: () => window.API,
    cleanError: (error) => window.VesperErrors.cleanError(error),
    onError: (error) => { if (typeof window.toast === "function") window.toast(error.hint ? error.message + "：" + error.hint : error.message, 4000); },
  });
  window.VesperApi.createApi = createApi;
}
})();