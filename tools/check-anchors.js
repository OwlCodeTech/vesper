// check-anchors.js — 校验编辑锚点在打包文件中的出现次数
const fs = require('fs');
const s = fs.readFileSync('app/src/renderer-original/assets/index-BkOohm1T.js', 'utf8');
function cnt(a) { let i = -1, c = 0; while ((i = s.indexOf(a, i + 1)) !== -1) c++; return c; }
const anchors = [
  '},RP=(',
  'QI().online?i.jsx(e3e,{}):i.jsx(at,{',
  ',i.jsx(pBe,{}),i.jsx(mBe,{})',
  'hy=({minimal:e=!1})=>{',
  '},E3e=({sort:e})=>{',
  ',se=async()=>{',
  'primary:["#FF306E"',
  '"Stacher Version":"Stacher 版本"',
  'i.jsx(Dt,{my:6}),i.jsx(ge,{gap:"xs",children:i.jsx(be,{variant:"subtle",size:"xs",leftSection:i.jsx(Hl,{size:14}),onClick:()=>window.API.navigate("https://stacher.io"),children:"stacher.io"})})',
  'q=()=>{navigator.clipboard.readText().then(le=>typeof le=="string"&&t(le))},',
  'upgradeCta:i.jsx(be,{leftSection:i.jsx(Ms,{size:16}),onClick:()=>{n(!0),window.API.navigate(IN)},children:o("Continue Supporting Stacher!")})',
  '{type:"item",icon:i.jsx(Mk,{size:14}),label:i.jsx(In,{text:v("Donate to Stacher")}),action:()=>{window.API.navigate(`${$N}`)}},{type:"separator"},',
];
for (const a of anchors) console.log(cnt(a), '<=', JSON.stringify(a.slice(0, 70)));
