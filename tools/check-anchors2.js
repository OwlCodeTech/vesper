// check-anchors2.js — 第二批清理锚点唯一性校验
const fs = require('fs');
const s = fs.readFileSync('app/src/renderer-original/assets/index-BkOohm1T.js', 'utf8');
function cnt(a) { let i = -1, c = 0; while ((i = s.indexOf(a, i + 1)) !== -1) c++; return c; }
const anchors = [
  'gradient:{from:"red",to:"grape",deg:45}',
  'c("Theme"),i.jsx(Y8,{})',
  'c("Library"),i.jsx(Y8,{})',
  'rightSection:i.jsx(Y8,{})',
  'i.jsx(De,{color:"red",variant:"subtle",onClick:()=>{window.API.getLicense()}',
  'color:a===T?"pink":void 0',
  'color:!a||a==="default-configuration"?"pink":void 0',
];
for (const a of anchors) console.log(cnt(a), '<=', JSON.stringify(a.slice(0, 70)));
