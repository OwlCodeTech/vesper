const fs=require('fs');
const src=fs.readFileSync('app/src/renderer-original/assets/index-BkOohm1T.js','utf8');
const BS=String.fromCharCode(92);
let depth=0,line=1,inS=null,inTpl=0,inCmt=false;
const stack=[];
function show(pos){console.log('EXTRA close at line',line,'offset',pos);console.log(JSON.stringify(src.slice(pos-90,pos+50)));process.exit(0);}
for(let k=0;k<src.length;k++){
  const ch=src[k],nx=src[k+1]||'';
  if(ch===BS){k++;continue;}
  if(ch==='\n'){line++;inCmt=false;continue;}
  if(inCmt)continue;
  if(inTpl>0){if(ch==='`'){inTpl--;stack.pop();}else if(ch==='$'&&nx==='{'&&src[k-1]!==BS){inTpl++;stack.push('tpl');}continue;}
  if(inS){if(ch===inS)inS=null;continue;}
  if(ch==='"'||ch==="'"){inS=ch;continue;}
  if(ch==='`'){inTpl++;stack.push('tpl');continue;}
  if(ch==='/'&&nx==='*'){inCmt=true;k++;continue;}
  if(ch==='/'&&nx==='/'){inCmt=true;continue;}
  if(ch==='{'){depth++;stack.push('brace');continue;}
  if(ch==='}'){
    const top=stack[stack.length-1];
    if(top==='tpl'){inTpl--;stack.pop();continue;}
    if(depth===0){show(k);}
    depth--;stack.pop();continue;
  }
  if(ch==='('){stack.push('paren');continue;}
  if(ch===')'){
    const top=stack[stack.length-1];
    if(top==='paren'){stack.pop();continue;}
    if(depth===0){show(k);}
    continue;
  }
}
console.log('end depth',depth,'inTpl',inTpl,'inS',inS,'line',line,'stack',stack.length);
if(stack.length&&stack[0]&&stack[0]!=='paren'){console.log('first unclosed:',stack[0]);}
