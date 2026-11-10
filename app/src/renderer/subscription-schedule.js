"use strict";

const UNIT_MS = { minutes: 60000, hours: 3600000, days: 86400000 };

function periodMs(subscription) {
  const unit = UNIT_MS[subscription && subscription.intervalUnit] || UNIT_MS.days;
  const interval = Math.max(1, Number(subscription && subscription.interval) || 1);
  return interval * unit;
}

function isValidSubscriptionUrl(value) {
  try {
    const parsed = new URL(String(value || "").trim());
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function formatDate(timestamp) {
  const date = new Date(Number(timestamp));
  if (Number.isNaN(date.getTime())) return "未知";
  return date.toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function describeSchedule(subscription, now = Date.now()) {
  const last = Number(subscription && subscription.lastDownload) || 0;
  const period = periodMs(subscription);
  const due = last === 0 || now - last >= period;
  return {
    lastText: last ? formatDate(last) : "从未运行",
    nextText: due ? "现在" : formatDate(last + period),
    due,
  };
}

if (typeof module !== "undefined" && module.exports) module.exports = { UNIT_MS, periodMs, isValidSubscriptionUrl, formatDate, describeSchedule };
if (typeof window !== "undefined") window.SubscriptionSchedule = { periodMs, isValidSubscriptionUrl, formatDate, describeSchedule };
