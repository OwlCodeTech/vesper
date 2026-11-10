// run-phase1.js — 解析 tools/edits/*.txt 并应用全部编辑
const fs = require('fs');
const path = require('path');
const runner = require('./apply-runner.js');

const dir = path.join(__dirname, 'edits');
const files = fs.readdirSync(dir).filter(f => f.endsWith('.txt')).sort();

for (const f of files) {
  const raw = fs.readFileSync(path.join(dir, f), 'utf8').replace(/\r\n/g, '\n');
  if (raw.includes('<<<BETWEEN>>>')) {
    const metaPart = raw.split('<<<NEW>>>')[0];
    const newPart = raw.split('<<<NEW>>>' + '')[1].replace(/^\n/, '');
    let file = null, start = null, end = null;
    for (const ln of metaPart.split('\n')) {
      if (ln.startsWith('#FILE:')) file = ln.slice(6).trim();
      if (ln.startsWith('#START:')) start = JSON.parse(ln.slice(7).trim());
      if (ln.startsWith('#END:')) end = JSON.parse(ln.slice(5).trim());
    }
    runner.applyBetween(file, start, end, newPart);
    console.log(f + ': between edit queued');
  } else {
    const afterOld = raw.split('<<<OLD>>>' + '')[1];
    const parts = afterOld.split('<<<NEW>>>');
    const oldS = parts[0].replace(/^\n/, '').replace(/\n$/, '');
    const newS = (parts[1] || '').replace(/^\n/, '').replace(/\n$/, '');
    let file = null;
    let expected = 1;
    for (const ln of raw.split('\n')) {
      if (ln.startsWith('#FILE:')) file = ln.slice(6).trim();
      if (ln.startsWith('#EXPECTED:')) expected = parseInt(ln.slice(10).trim(), 10);
    }
    runner.applyEdit(file, oldS, newS, expected);
    console.log(f + ': rep edit queued');
  }
}
runner.save();
