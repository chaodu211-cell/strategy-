// 第 19 版的补充：每次见顶预警恢复了几天、和现役版差多少；8 种邻近写法和信号错开后的分布。只看分布，不从里面挑。
// 用法：node 见顶恢复.mjs ex|rv [错开次数，默认 200]
import * as F from './快速引擎.mjs';import {V,clone,settings} from './候选.mjs';
const f=process.argv[2],N=+(process.argv[3]??200),c=settings(f),D=F.data(),P=x=>(x*100).toFixed(1),B=F.go(clone(c)),a=B.a,n=B.nav.length;
const R=F.go(V['19 见顶回到均线下就恢复'](clone(c))),Z=F.go(V['t 去掉见顶'](clone(c))),ld=(r,i)=>Math.log(r.nav[i]/B.nav[i]);
// 逐次：按 Exeter 用的那串见顶日切段，到下一次预警前一天（最多 63 天，成交晚一天再加 2 天）
const ev=[];for(let t=a;t<a+n;t++)if(D.sig[t]&32)ev.push(t);
let sum=0;for(const [j,t] of ev.entries()){const e=Math.min(a+n-1,t+62,(ev[j+1]??1e9)-1);let off=0,dif=0,ab=0;
  const g=(r,i)=>{let s=0;for(const m of r.tg.mem)s+=m.exp[i];return s/r.tg.mem.length;};
  for(let i=t;i<=e;i++){if(!(D.sig[i]&256))off++;if(Math.abs(g(R,i)-g(B,i))>.01)dif++;}
  const i0=t-a,i1=Math.min(n-1,e-a+2),d=r=>P(ld(r,i1)-ld(r,i0)),q=B.nav;let l=1,mn=0;for(let i=t+1;i<=e;i++){l*=1+D.ret[i*D.n+D.q];mn=Math.min(mn,l-1);}
  sum+=ld(R,i1)-ld(R,i0);
  console.log(`${D.dates[t]} 共 ${e-t+1} 天，CCC 回到均线下 ${off} 天，仓位真有差别 ${dif} 天 | QQQ 同期 ${P(l-1)}%，途中最低 ${P(mn)}% | 对现役版：第 19 版 ${d(R)}，整条去掉 ${d(Z)}`);}
console.log(`合计 ${P(sum)}，全程对数差 ${P(ld(R,n-1))}`);
const S=r=>F.summary(r),show=s=>`${P(s.full.cagr)} / ${P(s.full.mdd)} / ${s.full.sharpe.toFixed(3)}（前 ${s.A.sharpe.toFixed(3)} 后 ${s.B.sharpe.toFixed(3)}）`,b=S(B);
console.log('现役',show(b));console.log('去掉见顶',show(S(Z)));
const L=[];for(const once of [false,true])for(const k of [1,3,5,10])L.push({k,once});
const go=(x,k)=>S(F.go(Object.assign(clone(c),{x:{topRel:x}}),{},k?{shiftLift:k}:{}));
const real=L.map(x=>go(x));L.forEach((x,i)=>console.log(`连续 ${x.k} 天，${x.once?'作废':'可恢复'}  ${show(real[i])}`));
const best=Math.max(...real.map(s=>s.full.sharpe)),two=s=>s.A.sharpe>b.A.sharpe+1e-9&&s.B.sharpe>b.B.sharpe+1e-9;let ge=0;const cnt=[];
for(let i=0;i<N;i++){const k=Math.round(n*(.03+.94*i/(N-1))),r=L.map(x=>go(x,k));if(Math.max(...r.map(s=>s.full.sharpe))>=best-1e-12)ge++;cnt.push(r.filter(two).length);}
console.log(`8 种里前后两半都更高 ${real.filter(two).length}（错开后中位 ${cnt.sort((x,y)=>x-y)[N>>1]}）；最好的夏普 ${best.toFixed(3)}，错开后最好的一种不比它差的占 ${P((1+ge)/(N+1))}%`);
