// ctx.js — 提取文件中锚点前后上下文，用于安全定位压缩代码
// 用法: node ctx.js <file> <anchor>...   anchor 可为文本或 pos:<数字>
const fs = require('fs');
const [, , file, ...anchors] = process.argv;
const s = fs.readFileSync(file, 'utf8');
for (const a of anchors) {
  let positions = [];
  if (/^pos:\d+$/.test(a)) {
    positions = [parseInt(a.slice(4), 10)];
  } else {
    let idx = -1;
    while ((idx = s.indexOf(a, idx + 1)) !== -1) positions.push(idx);
    if (!positions.length) { console.log(`=== "${a}" NOT FOUND ===`); continue; }
  }
  for (const p of positions) {
    console.log(`=== @${p} ===`);
    console.log(s.slice(Math.max(0, p - 450), p + 650));
    console.log();
  }
}
