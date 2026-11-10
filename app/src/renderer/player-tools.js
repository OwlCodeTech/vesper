"use strict";

function formatVttTime(milliseconds) {
  const total = Math.max(0, Math.round(Number(milliseconds) || 0));
  const hours = Math.floor(total / 3600000);
  const minutes = Math.floor((total % 3600000) / 60000);
  const seconds = Math.floor((total % 60000) / 1000);
  const millis = total % 1000;
  return String(hours).padStart(2, "0") + ":" + String(minutes).padStart(2, "0") + ":" + String(seconds).padStart(2, "0") + "." + String(millis).padStart(3, "0");
}

function cuesToVtt(cues) {
  const rows = (Array.isArray(cues) ? cues : []).filter((cue) => cue && Number.isFinite(Number(cue.t_ms)) && Number.isFinite(Number(cue.end_t_ms)) && String(cue.text || "").trim());
  if (!rows.length) return "WEBVTT\n\n";
  return "WEBVTT\n\n" + rows.map((cue, index) => {
    const text = String(cue.text).replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
    return (index + 1) + "\n" + formatVttTime(cue.t_ms) + " --> " + formatVttTime(cue.end_t_ms) + "\n" + text + "\n";
  }).join("\n") + "\n";
}

function dataUrlForVtt(cues) {
  return "data:text/vtt;charset=utf-8," + encodeURIComponent(cuesToVtt(cues));
}

if (typeof module !== "undefined" && module.exports) module.exports = { formatVttTime, cuesToVtt, dataUrlForVtt };
if (typeof window !== "undefined") window.PlayerTools = { formatVttTime, cuesToVtt, dataUrlForVtt };
