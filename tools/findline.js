const fs=require('fs');
const src=fs.readFileSync('app/src/renderer-original/assets/index-BkOohm1T.js','utf8');
const lines=src.split('\n');
let off=0;
for(let i=0;i<1217;i++)off+=lines[i].length+1;
console.log('line 1218 offset:',off,'len',lines[1217].length);
console.log('HEAD:',JSON.stringify(lines[1217].slice(0,110)));
console.log('TAIL:',JSON.stringify(lines[1217].slice(-110)));
const marks=[['hy',s.indexOf('hy=({minimal')],['RNe',s.indexOf('},RNe=')],['pasteEff',s.indexOf('pasteEff=')],['menu-donate-removed',s.indexOf('{type:"item",icon:i.jsx(Mk,')]];
for(const [n,p] of marks){
  let line=1,off2=0;
  for(let k=0;k<src.length&&off2<p;k++){if(src[k]==='\n')line++;off2++;}
  console.log(n,'@byte',p,'=> line',line);
}
