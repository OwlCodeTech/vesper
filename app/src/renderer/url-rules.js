"use strict";

(function initUrlRules(globalScope) {
  function normalizeRules(rules) {
    if (!Array.isArray(rules)) return [];
    return [...rules].sort((left, right) => {
      const orderDiff = Number(left?.order_index || 0) - Number(right?.order_index || 0);
      if (orderDiff !== 0) return orderDiff;
      return Number(left?.id || 0) - Number(right?.id || 0);
    });
  }

  function isRuleEnabled(rule) {
    if (!rule || typeof rule !== "object") return false;
    if (rule.enabled === false || rule.enabled === 0 || rule.enabled === "0") return false;
    return Boolean(String(rule.pattern || "").trim()) && Boolean(String(rule.configuration_name || "").trim());
  }

  function testRulePattern(urlText, rule) {
    const text = String(urlText || "").trim();
    const pattern = String(rule?.pattern || "").trim();
    if (!text || !pattern) return false;
    if (rule.is_regex === true || rule.is_regex === 1 || rule.is_regex === "1") {
      try {
        return new RegExp(pattern, "i").test(text);
      } catch {
        return false;
      }
    }
    return text.toLowerCase().includes(pattern.toLowerCase());
  }

  function matchUrlRule(urlText, rules, availableConfigs = null) {
    const text = String(urlText || "").trim();
    if (!text) return null;
    const allowed = Array.isArray(availableConfigs) && availableConfigs.length ? new Set(availableConfigs) : null;
    for (const rule of normalizeRules(rules)) {
      if (!isRuleEnabled(rule)) continue;
      if (allowed && !allowed.has(rule.configuration_name)) continue;
      if (testRulePattern(text, rule)) return rule;
    }
    return null;
  }

  const api = { normalizeRules, isRuleEnabled, testRulePattern, matchUrlRule };
  globalScope.VesperUrlRules = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
