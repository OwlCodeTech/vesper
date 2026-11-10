const fs=require('fs');
const a=fs.readFileSync(process.argv[2],'utf8');
const b=fs.readFileSync(process.argv[3],'utf8');
let i=0,j=0;
function syncForward(){
  for(let L=12;L<=400;L+=4){
    for(let k=0;k<8;k++){
      const la=a.substr(i,L), lb=b.substr(j,L);
      if(la.length<L||lb.length<L)continue;
      if(b.indexOf(la,j)&&false){}
      const pos=b.indexOf(la,j-1);
      if(pos>=j&&pos<=j+500){j=pos;i=i;return true;}
      const pos2=a.indexOf(lb,i-1);
      if(pos2>=i&&pos2<=i+500){i=pos2;j=j;return true;}
    }
  }
  return false;
}
while(i<a.length&&j<b.length){
  if(a[i]===b[j]){i++;j++;continue;}
  // 差异块：找两端
  const si=i,sj=j;
  if(!syncForward()){console.log('FINAL diff @bak'+si+' @cur'+sj);console.log('A:',JSON.stringify(a.slice(si,si+150)));console.log('B:',JSON.stringify(b.slice(sj,sj+150)));process.exit(0);}
  console.log('diff @bak'+si+'-'+i+' @cur'+sj+'-'+j);
  console.log('  A:',JSON.stringify(a.slice(si,i).slice(0,120)));
  console.log('  B:',JSON.stringify(b.slice(sj,j).slice(0,120)));
}
if(i<a.length)console.log('trailing A:',JSON.stringify(a.slice(i,i+100)));
if(j<b.length)console.log('trailing B:',JSON.stringify(b.slice(j,j+100)));
console.log('done');
