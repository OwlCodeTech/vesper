// apply-edits.js — 第一阶段精准清理（部分1：框架与编辑1-4）
// 每处编辑先校验锚点出现次数，任一失败则整体不写入。
const fs = require('fs');

const BUNDLE = 'app/src/renderer-original/assets/index-BkOohm1T.js';
const ZH = 'app/src/renderer-original/assets/zh-BO_rvAU_.js';
const CSS = 'app/src/renderer-original/assets/index-DiSDVuKD.css';
const MOBILE = 'app/src/mobile/index.html';

let s = fs.readFileSync(BUNDLE, 'utf8');
let z = fs.readFileSync(ZH, 'utf8');
let css = fs.readFileSync(CSS, 'utf8');
let mobile = fs.readFileSync(MOBILE, 'utf8');

const failed = [];
let applied = 0;
function cnt(src, a) { let i = -1, c = 0; while ((i = src.indexOf(a, i + 1)) !== -1) c++; return c; }

function rep(file, oldS, newS, expected) {
  expected = expected === undefined ? 1 : expected;
  const src = { bundle: s, zh: z, css: css, mobile: mobile }[file];
  const c = cnt(src, oldS);
  if (c !== expected) { failed.push('[' + file + '] count ' + c + ' != ' + expected + ': ' + oldS.slice(0, 70)); return; }
  const out = src.split(oldS).join(newS);
  if (file === 'bundle') s = out; else if (file === 'zh') z = out; else if (file === 'css') css = out; else mobile = out;
  applied++;
}

function repBetween(oldStart, oldEnd, newText) {
  const st = s.indexOf(oldStart);
  const en = s.indexOf(oldEnd, st + 1);
  if (st === -1 || en === -1) { failed.push('repBetween not found: ' + oldStart.slice(0, 40)); return; }
  s = s.slice(0, st) + newText + s.slice(en);
  applied++;
}

/* 1. 默认主题：粉色改中性蓝主色阶（索引6为主色 #2563EB） */
rep('bundle',
  'primary:["#FF306E","#FF306E","#PRIM" + "ary".slice(0, 0)',
  '');

module.exports = { rep, repBetween, get bundle() { return s; } };
