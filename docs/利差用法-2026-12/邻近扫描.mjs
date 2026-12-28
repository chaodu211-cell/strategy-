// 急升的 138 种邻近写法：有几种比现役版好；再把信号整串错开，每次取最好的一种，看真实日期排在哪里。只看分布，不从里面挑。
// 用法：node 邻近扫描.mjs ex|rv [错开次数，默认 200]。W=进程数，默认 4；四个进程时 Exeter 约 1 分钟，River 约 5 分钟。
import {Worker,isMainThread,parentPort} from 'node:worker_threads';
import * as F from './快速引擎.mjs';import {buy,clone,settings} from './候选.mjs';
const L=[],add=(g,name,x,days)=>L.push({g,name,x,days});
for(const src of ['ccc','bb','both'])for(const w of [5,10,21,42,63])for(const thr of [90,95])for(const [use,o] of [['cut',{}],['cap',{}],['flat',{days:1}]])
  add('减仓',`${src} ${w}日 ≥${thr} ${{cut:'×0.5',cap:'封顶',flat:'清仓'}[use]}`,{sig:{kind:'spike',src,w,thr},use,...o});
for(const w of [10,21,42,63])for(const [use,o,n] of [['top',{},'×0.7 63天'],['flat',{days:14},'清仓14天'],['flat',{days:63},'清仓63天']])
  add('见顶',`ccc ${w}日 ${n}`,{sig:{kind:'high',src:'ccc',w,thr:95,near:5,cool:63},use,...o});
for(const src of ['ccc','bb'])for(const w of [21,42,63])for(const days of [20,34,53])for(const dd of [10,0])
  add('抄底',`${src} ${w}日 ${days}天 ${dd?'已跌10%':'不看跌幅'}`,{sig:{kind:'fall',src,w,thr:95,look:20,dd,cool:20},use:'bottom'},days);
const one=(f,i,k)=>{const c=clone(settings(f)),l=L[i];if(l?.days)buy(c,l.days);if(l)c.x=structuredClone(l.x);const s=F.summary(F.go(c,{},k?{shiftSig:k}:{}));return [s.full.sharpe,s.A.sharpe,s.B.sharpe,s.full.cagr,s.full.mdd];};
if(!isMainThread)parentPort.on('message',({id,f,k})=>parentPort.postMessage({id,out:L.map((_,i)=>one(f,i,k))}));
else{
  const f=process.argv[2],N=+(process.argv[3]??200),c=settings(f),n=F.data().dates.filter(d=>d>=c.start&&d<=c.end).length,ks=[0,...Array.from({length:N},(_,i)=>Math.round(n*(.03+.94*i/(N-1))))],res=[];
  let at=0;await Promise.all(Array.from({length:+(process.env.W??4)},()=>new Promise(done=>{const w=new Worker(new URL(import.meta.url)),feed=()=>{if(at>=ks.length){w.terminate();return done();}w.postMessage({id:at,f,k:ks[at++]});};w.on('message',m=>{res[m.id]=m.out;feed();});w.on('error',e=>{throw e;});feed();})));
  const b=one(f,-1),P=x=>(x*100).toFixed(1),real=res[0],show=r=>`${P(r[3])} / ${P(r[4])} / ${r[0].toFixed(3)}`;
  console.log(`${f} 现役 ${show(b)}，${L.length} 种`);
  for(const g of ['减仓','见顶','抄底','全部']){const I=L.map((l,i)=>i).filter(i=>g==='全部'||L[i].g===g),up=I.filter(i=>real[i][0]>b[0]+1e-9),two=I.filter(i=>real[i][1]>b[1]+1e-9&&real[i][2]>b[2]+1e-9),best=I.reduce((a,i)=>real[i][0]>real[a][0]?i:a),
      mx=res.slice(1).map(r=>Math.max(...I.map(i=>r[i][0]))),cnt=res.slice(1).map(r=>I.filter(i=>r[i][1]>b[1]+1e-9&&r[i][2]>b[2]+1e-9).length),med=I.map(i=>real[i][0]).sort((x,y)=>x-y)[I.length>>1];
    console.log(`${g} ${I.length} 种：全程夏普更高 ${up.length}，前后两半都更高 ${two.length}（错开后中位 ${cnt.slice().sort((x,y)=>x-y)[N>>1]}，不少于真实的占 ${P(cnt.filter(x=>x>=two.length).length/N)}%），夏普中位 ${med.toFixed(3)}，最好 ${L[best].name} ${show(real[best])}；错开后最好的一种不比它差的占 ${P((1+mx.filter(x=>x>=real[best][0]-1e-12).length)/(N+1))}%`);
    if(process.env.LIST&&g!=='全部')console.log('   两半都更高：'+(two.map(i=>`${L[i].name} ${show(real[i])}`).join('；')||'无'));}
}
