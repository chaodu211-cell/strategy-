// 预注册里答应另外报告、不参与判定的几样：晚一天且成本翻倍、两次熊市、按段拆开、整块重抽。用法：node 另外报告.mjs ex|rv [版本号 …]
import * as F from './快速引擎.mjs';import {V,clone,settings,pick} from './候选.mjs';
import {rng} from '../../scripts/robustness/lib.mjs';
const f=process.argv[2],c=settings(f),D=F.data(),B=F.go(clone(c)),a=B.a,N=B.nav.length,P=x=>(x*100).toFixed(1),day=i=>D.dates[a+i];
const BEAR=[['2007-10-31','2009-03-09'],['2021-11-19','2022-12-28']],ix=d=>D.dates.findIndex(x=>x>=d)-a;
const late=k=>F.summary(F.go(V[k](clone(c)),{},{},{lag:2,cost:2})).full;
const bear=(n,x,y)=>{const i=ix(x),j=ix(y);let p=n[i],m=0;for(let k=i;k<=j;k++){p=Math.max(p,n[k]);m=Math.min(m,n[k]/p-1);}return `${P(n[j]/n[i]-1)}% / ${P(m)}%`;};
// 按段拆开：从目标开始不同算到下一段开始（间隔 5 天以内算同一段），各段合计等于全程的对数差
function parts(r){const st=[],ld=i=>Math.log(r.nav[i]/B.nav[i]);let last=-99;
  for(let i=1;i<N;i++){const t=a+i-1;let d=0;for(let j=0;j<D.n;j++)d=Math.max(d,Math.abs(r.W[t*D.n+j]-B.W[t*D.n+j]));if(d>1e-6){if(i-last>5)st.push(i);last=i;}}
  const g=st.map((s,j)=>({d:day(s).slice(0,7),x:ld(j+1<st.length?st[j+1]-1:N-1)-ld(s-1)})).sort((x,y)=>y.x-x.x),tot=ld(N-1),top=g.slice(0,3).reduce((s,x)=>s+x.x,0);
  return `${g.length} 段，${g.filter(x=>x.x>0).length} 段赚，合计 ${P(tot)}，去掉最好 3 段（${g.slice(0,3).map(x=>x.d+' '+P(x.x)).join('、')}）剩 ${P(tot-top)}，最差 ${g.slice(-3).reverse().map(x=>x.d+' '+P(x.x)).join('、')}`;}
// 整块重抽：63 天一块，3,000 次，候选和现役用同样的块
const ret=n=>{const o=new Float64Array(N-1);for(let i=1;i<N;i++)o[i-1]=n[i]/n[i-1]-1;return o;},T=N-1,L=63;
const cum=x=>{const s=new Float64Array(2*T+1),q=new Float64Array(2*T+1);for(let i=0;i<2*T;i++){s[i+1]=s[i]+x[i%T];q[i+1]=q[i]+x[i%T]**2;}return {s,q};};
const sharpe=(z,st)=>{let s=0,q=0;for(const i of st){s+=z.s[i+L]-z.s[i];q+=z.q[i+L]-z.q[i];}const n=st.length*L,m=s/n;return m/Math.sqrt(q/n-m*m)*Math.sqrt(252);};
const names=pick(f,process.argv.slice(3)),runs=names.map(k=>F.go(V[k](clone(c)))),u=rng(20261228),cb=cum(ret(B.nav)),cs=runs.map(r=>cum(ret(r.nav))),win=names.map(()=>0);
for(let k=0;k<3000;k++){const st=Array.from({length:Math.ceil(T/L)},()=>Math.floor(u()*T)),x=sharpe(cb,st);cs.forEach((z,i)=>{if(sharpe(z,st)>x)win[i]++;});}
const show=(k,r,rest)=>{const l=late(k);console.log(`${k}\n   晚一天且成本翻倍 ${P(l.cagr)} / ${P(l.mdd)} / ${l.sharpe.toFixed(3)} | 两次熊市（收益 / 途中回撤） ${BEAR.map(b=>bear(r.nav,...b)).join('，')}${rest}`);};
show('现役',B,'');names.forEach((k,i)=>show(k,runs[i],` | 整块重抽夏普更高 ${(win[i]/30).toFixed(1)}%\n   ${parts(runs[i])}`));
