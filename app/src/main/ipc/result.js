"use strict";

// 新增 IPC 通道的统一返回格式：{ ok: true, data } 或 { ok: false, error: { code, message, hint } }。
// 旧通道保持原有返回值不变。
const ok = (data = null) => ({ ok: true, data });
const fail = (code, message, hint = "") => ({ ok: false, error: { code: String(code || "INTERNAL"), message: String(message || code || "INTERNAL"), hint: String(hint || "") } });
const wrap = (handler) => async (...args) => {
  try { return ok(await handler(...args)); }
  catch (error) { return fail(error?.code || "INTERNAL", error?.message || error, error?.hint); }
};

module.exports = { ok, fail, wrap };