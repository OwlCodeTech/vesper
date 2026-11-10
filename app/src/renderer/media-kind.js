"use strict";

const VIDEO = ["mp4", "mkv", "webm", "avi", "mov", "wmv", "m4v", "flv", "ts", "mpg", "mpeg"];
const AUDIO = ["mp3", "m4a", "flac", "wav", "aac", "ogg", "opus", "wma"];
const IMAGE = ["gif", "jpg", "jpeg", "png", "webp", "bmp", "avif"];

function classifyMediaKind(filename) {
  const ext = (String(filename || "").split(".").pop() || "").toLowerCase();
  if (VIDEO.includes(ext)) return "video";
  if (AUDIO.includes(ext)) return "audio";
  if (IMAGE.includes(ext)) return "image";
  return "other";
}

if (typeof module !== "undefined" && module.exports) module.exports = { mediaKind: classifyMediaKind, VIDEO, AUDIO, IMAGE };
if (typeof window !== "undefined") window.MediaKind = { mediaKind: classifyMediaKind };
