"use strict";

// 第 6.10 节：从分享文案中提取链接。只清理外围标点，不删除查询参数。
const TRAILING_PUNCTUATION = /[)\]}>.,;:!?，。；：！？、）】》”’"'\u3002\u3001\uff0c\uff1b\uff1a\uff01\uff1f]+$/;

function trimTrailing(value) {
  let next = String(value || "").trim();
  let previous = "";
  while (next !== previous) {
    previous = next;
    next = next.replace(TRAILING_PUNCTUATION, "");
  }
  return next;
}

function extractUrls(text) {
  const source = String(text || "");
  const found = [];
  const pattern = /https?:\/\/[^\s<>"'\u3000-\u303f\uff00-\uffef]+/gi;
  let match;
  while ((match = pattern.exec(source)) !== null) {
    const url = trimTrailing(match[0]);
    if (url && !found.includes(url)) found.push(url);
  }
  return found;
}

function classifyInput(text) {
  const urls = extractUrls(text);
  return { urls, hasTextWithoutUrl: String(text || "").trim().length > 0 && urls.length === 0 };
}

function classifyBatchUrls(text) {
  const urls = extractUrls(text);
  const looksPlaylist = urls.filter((url) => /[?&](list|playlist|collection)=|\/playlist\//i.test(url));
  const generic = urls.filter((url) => !looksPlaylist.includes(url));
  return {
    urls,
    playlistCandidates: looksPlaylist,
    individual: generic,
    note: urls.length === 0 ? "未找到有效链接" : (looksPlaylist.length ? "检测到可能的播放列表链接，会在解析后按真实条目数确认" : "按独立链接逐条解析；普通网页不会自动扩展为全站采集"),
  };
}

module.exports = { extractUrls, classifyInput, classifyBatchUrls, trimTrailing };
