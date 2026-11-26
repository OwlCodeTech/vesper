"use strict";

// 包在函数里，避免与页面其他经典脚本的全局名冲突。
(function () {
// 下载与解析错误的统一分类。主进程给错误对象打上 errorCode，界面按 code 显示中文提示和建议。
// 规则按顺序匹配，越具体的放越前面。
const ERROR_RULES = [
  { code: "FFMPEG_MISSING", test: /ffmpeg (?:not found|is not installed)|ffprobe (?:and ffmpeg )?not found|ffmpeg-location .*does not exist/i },
  { code: "DISK_FULL", test: /no space left|enospc|disk (?:is )?full/i },
  { code: "PERMISSION", test: /operation not permitted|permission denied|eacces|eperm|access is denied/i },
  { code: "LOGIN_REQUIRED", test: /sign in to confirm|login required|requires? (?:a )?login|members[- ]only|private video|--cookies|cookie database|http error 401|http error 403/i },
  { code: "GEO_BLOCKED", test: /available in your country|not available in your (?:region|location)|geo[- ]?restrict|geo[- ]?block/i },
  { code: "RATE_LIMITED", test: /http error 429|too many requests|rate[- ]?limit/i },
  { code: "NOT_FOUND", test: /http error 404|video unavailable|has been removed|does not exist|not found/i },
  { code: "UNSUPPORTED_URL", test: /unsupported url|no suitable extractor|not a valid url/i },
  { code: "FORMAT_UNAVAILABLE", test: /requested format is not available|format .* not available/i },
  { code: "NETWORK", test: /timed? ?out|econnreset|econnrefused|getaddrinfo|enotfound|network is unreachable|connection (?:reset|refused|aborted)|unable to download webpage/i },
  { code: "FFMPEG_ERROR", test: /ffmpeg|postprocessing|'nonetype' object has no attribute 'lower'/i },
];

const ERROR_TEXT = {
  LOGIN_REQUIRED: { message: "该内容需要登录或访问权限", hint: "在下载配置中设置“从浏览器读取 Cookie”，或确认账号有权观看后重试。" },
  GEO_BLOCKED: { message: "该内容在当前地区不可用", hint: "检查代理设置后重试。" },
  RATE_LIMITED: { message: "请求过于频繁，被网站暂时限制", hint: "减少同时下载数量，稍等几分钟再重试。" },
  NOT_FOUND: { message: "内容不存在或已被删除", hint: "确认链接在浏览器中可以打开。" },
  UNSUPPORTED_URL: { message: "无法识别该链接中的媒体", hint: "可能是普通网页、失效的短链或不受支持的网站。" },
  NETWORK: { message: "网络连接失败", hint: "检查网络或代理设置后重试。" },
  FFMPEG_MISSING: { message: "缺少 FFmpeg 组件", hint: "到“设置 → 组件”中安装 FFmpeg。" },
  FFMPEG_ERROR: { message: "合并或转码时出错", hint: "查看日志；可以尝试改用“最佳”格式或更新 FFmpeg。" },
  DISK_FULL: { message: "磁盘空间不足", hint: "清理磁盘或在下载配置中更换保存位置。" },
  FORMAT_UNAVAILABLE: { message: "所选格式不可用", hint: "改用“最佳”格式后重试。" },
  PERMISSION: { message: "没有写入保存位置的权限", hint: "在下载配置中更换保存位置，或检查文件是否被占用。" },
  UNKNOWN: { message: "下载失败", hint: "可以复制错误信息或查看日志了解原因。" },
};

// 去掉 Electron 给 IPC 错误加的前缀，只保留可读原因。全项目只在这里写这条正则。
function cleanError(error) {
  return String(error?.message || error || "").replace(/^Error invoking remote method '[^']+': (?:Error: )?/, "");
}

function classifyErrorCode(message) {
  const text = String(message || "");
  for (const rule of ERROR_RULES) if (rule.test.test(text)) return rule.code;
  return "UNKNOWN";
}

// 返回 { code, message, hint, detail }。detail 是去掉 IPC 前缀后的原始错误，最多 220 字。
function describeError(error) {
  const raw = cleanError(error)
    .replace(/\s+/g, " ")
    .trim();
  const given = error && typeof error === "object" ? error.code : "";
  const code = given && ERROR_TEXT[given] ? given : classifyErrorCode(raw);
  const text = ERROR_TEXT[code];
  return { code, message: text.message, hint: text.hint, detail: raw.length > 220 ? raw.slice(0, 220) + "…" : raw };
}

if (typeof module !== "undefined" && module.exports) module.exports = { ERROR_RULES, ERROR_TEXT, cleanError, classifyErrorCode, describeError };
if (typeof window !== "undefined") window.VesperErrors = { cleanError, classifyErrorCode, describeError, ERROR_TEXT };
})();
