// apply-runner.js — 通用精准替换执行器
// 用法: node tools/apply-runner.js
const fs = require('fs');
const path = require('path');

const FILES = {
  bundle: 'app/src/renderer-original/assets/index-BkOohm1T.js',
  zh: 'app/src/renderer-original/assets/zh-BO_rvAU_.js',
  css: 'app/src/renderer-original/assets/index-DiSDVuKD.css',
  mobile: 'app/src/mobile/index.html',
};

let data = {};
const originals = {};
for (const [k, f] of Object.entries(FILES)) {
  data[k] = fs.readFileSync(f, 'utf8');
  originals[k] = data[k];
}

const failed = [];
let applied = 0;
function cnt(src, a) { let i = -1, c = 0; while ((i = src.indexOf(a, i + 1)) !== -1) c++; return c; }

function applyEdit(srcName, oldS, newS, expected) {
  const c = cnt(data[srcName], oldS);
  if (c !== expected) {
    failed.push('[' + srcName + '] count ' + c + ' != ' + expected + ': ' + oldS.slice(0, 70));
    return;
  }
  data[srcName] = data[srcName].split(oldS).join(newS);
  applied++;
}

function applyBetween(srcName, startA, endA, newText) {
  const st = data[srcName].indexOf(startA);
  const en = data[srcName].indexOf(endA, st + 1);
  if (st === -1 || en === -1) { failed.push('between not found: ' + startA.slice(0, 40)); return; }
  data[srcName] = data[srcName].slice(0, st) + newText + data[srcName].slice(en);
  applied++;
}

function save() {
  if (failed.length) {
    console.error('FAILED, nothing written:');
    failed.forEach(f => console.error('  ' + f));
    process.exit(1);
  }
  for (const [k, f] of Object.entries(FILES)) {
    if (data[k] !== originals[k]) {
      const bak = f + '.phase1-bak';
      if (!fs.existsSync(bak)) fs.copyFileSync(f, bak);
      fs.writeFileSync(f, data[k]);
      console.log('written: ' + f);
    }
  }
  console.log('applied ' + applied + ' edits OK');
}

module.exports = { applyEdit, applyBetween, save, data, cnt };
