// 六条标准，全用快速引擎，抽样、挡位和算法与 scripts/robustness/check.mjs 相同。
// 用法：node 六条.mjs ex|rv [版本号 …] [--tries N] [--shifts N]。不写版本号就跑全部候选；W=进程数，默认 4。四个进程时 Exeter 每版约 7 秒，River 约 40 秒。
// 版数和错开次数按登记时的来：前十版 10 版、400 次，第 11 到 18 版 18 版、720 次，第 19 版 19 版、760 次。第 16 版要设环境变量 BAA10Y，见 结果.md。
import {Worker,isMainThread,parentPort} from 'node:worker_threads';
import * as F from './快速引擎.mjs';import {V,clone,settings,pick} from './候选.mjs';
const {KNOBS,applyValues,jointDraws,grid}=await import('../../scripts/robustness/knobs.mjs');
const {sameRisk,quantile,median}=await import('../../scripts/robustness/lib.mjs');
const SC=[.5,.6,.7,.8,.9,1,1.1,1.2,1.3,1.4,1.5],SEED=20261212,DR=2000;
const EXTRA=[['ccc_bot','value',false],['ccc_bot','days',true]].map(([id,k,int])=>({id:id+'.'+k,label:id+' '+k,int,get:c=>{const r=c.rules.find(r=>r.id===id);return r&&r.action!=='ignore'?r[k]:undefined;},set:(c,v)=>{c.rules.find(r=>r.id===id)[k]=v;}}));
// 急升和扩散自己的参数；分位门槛不按 ±20% 挪，取 90 到 97.5
const X=(id,get,set,o={})=>EXTRA.push({id,label:id,get,set,...o}),sig=(k,o)=>X('x.sig.'+k,c=>c.x?.sig?.[k],(c,v)=>{c.x.sig[k]=v;},o);
for(const k of ['w','cool','look','n'])sig(k,{int:true});for(const k of ['near','dd'])sig(k,{});sig('thr',{vals:[90,92.5,95,97.5]});
X('x.days',c=>c.x?.days,(c,v)=>{c.x.days=v;},{int:true});X('x.deep',c=>c.x?.deep,(c,v)=>{c.x.deep=v;});
const late=v=>/^1[1-8] /.test(v);
const cfgOf=(f,v)=>V[v](clone(settings(f)));
const curOf=c=>{const o={};for(const k of KNOBS){const b=k.get(c);if(b!==undefined)o[k.id]=b;}return o;};
const mini=s=>({c:s.cagr,m:s.mdd,s:s.sharpe});
function work({f,v,kind,from,to,shifts}){
  const cfg=cfgOf(f,v),cur=curOf(cfg),out=[];F.data();
  if(kind==='draw'){const dr=jointDraws(cur,{},DR,SEED,.2);for(let i=from;i<to;i++){const c=clone(cfg),e=applyValues(c,dr[i]);const r=F.go(c,e),s=F.summary(r);out.push({i,f:mini(s.full),A:s.A.sharpe,B:s.B.sharpe,k:F.scaled(r,SC)});}}
  if(kind==='scan'){const jobs=scanJobs(cfg,cur);for(let i=from;i<Math.min(to,jobs.length);i++){const [id,val]=jobs[i],c=clone(cfg);let e={};const x=EXTRA.find(k=>k.id===id);if(x)x.set(c,val);else e=applyValues(c,{[id]:val});out.push({i,id,v:val,f:mini(F.summary(F.go(c,e)).full)});}}
  if(kind==='shift'){const n=F.data().dates.filter(d=>d>=cfg.start&&d<=cfg.end).length,D=F.data();for(let i=from;i<to;i++){const k=Math.round(n*(.03+.94*i/(shifts-1)));const env=late(v)?{shiftSig:k}:/^5 /.test(v)?{bot:F.shifted(D.bot,k,cfg)}:/^([67]|19) /.test(v)?{shiftLift:k}:{shiftAbove:k};out.push({i,...mini(F.summary(F.go(cfg,{},env)).full)});}}
  return out;
}
function scanJobs(cfg,cur){const j=[];for(const k of KNOBS)if(k.id in cur)for(const v of grid(k,cur[k.id],.2))j.push([k.id,v]);for(const k of EXTRA){const b=k.get(cfg);if(b!==undefined)for(const v of k.vals??grid(k,b,.2))j.push([k.id,v]);}return j;}
if(!isMainThread){parentPort.on('message',m=>{try{parentPort.postMessage({id:m.id,out:work(m)});}catch(e){parentPort.postMessage({id:m.id,err:String(e.stack)});}});}
else{
  const a=process.argv.slice(2),opt=k=>{const i=a.indexOf('--'+k);return i<0?undefined:a.splice(i,2)[1];};
  const oT=opt('tries'),oS=opt('shifts'),tries=v=>+(oT??(late(v)?18:/^19 /.test(v)?19:10)),shifts=v=>+(oS??(late(v)?720:/^19 /.test(v)?760:400)),goal='sharpe',f=a[0],vs=pick(f,a.slice(1)),only=v=>!/^10 /.test(v); // 第 10 版没有新开信号，第 6 条不适用
  const ws=Array.from({length:+(process.env.W??4)},()=>new Worker(new URL(import.meta.url)));
  const q=[],res={};
  for(const v of ['现役',...vs]){res[v]={draw:[],scan:[],shift:[]};
    for(let i=0;i<DR;i+=50)q.push({f,v,kind:'draw',from:i,to:i+50});const c=cfgOf(f,v),n=scanJobs(c,curOf(c)).length;for(let i=0;i<n;i+=30)q.push({f,v,kind:'scan',from:i,to:i+30});
    if(v!=='现役'&&only(v))for(let i=0,n=shifts(v);i<n;i+=25)q.push({f,v,kind:'shift',from:i,to:Math.min(n,i+25),shifts:n});}
  let n=0,bad=0;await Promise.all(ws.map(w=>new Promise(done=>{const feed=()=>{if(n>=q.length){w.terminate();return done();}const id=n++;w.postMessage({id,...q[id]});};w.on('message',m=>{if(m.err){bad++;console.error(m.err);}else res[q[m.id].v][q[m.id].kind].push(...m.out);feed();});feed();})));
  for(const v in res){for(const k in res[v])res[v][k].sort((x,y)=>x.i-y.i);}
  const P=x=>(x*100).toFixed(1),p3=x=>`${P(x.cagr)} / ${P(x.mdd)} / ${x.sharpe.toFixed(3)}`,B=res['现役'],bs=F.summary(F.go(cfgOf(f,'现役'))),mc=r=>r.draw.map(d=>d.f.m);
  const cliffs=(r,m0)=>{const g={};for(const s of r.scan)(g[s.id]??=[]).push(s);return Object.fromEntries(Object.entries(g).map(([id,l])=>{const w=l.reduce((a,b)=>b.f.m<a.f.m?b:a);return [id,{w:w.f.m,at:w.v,cliff:w.f.m<m0-.05}];}));};
  console.log(`\n== ${f} 现役 ${p3(bs.full)} | 扰动：年化中位 ${P(median(B.draw.map(d=>d.f.c)))} 夏普中位 ${median(B.draw.map(d=>d.f.s)).toFixed(3)} 最差5%回撤 ${P(quantile(mc(B),.05))} 破−50% ${P(mc(B).filter(x=>x<-.5).length/DR)}%`,bad?`出错 ${bad}`:'');
  const cb=cliffs(B,bs.full.mdd);
  for(const v of vs){const r=res[v],cfg=cfgOf(f,v),s=F.summary(F.go(cfg)),cc=cliffs(r,s.full.mdd),cur=curOf(cfg),cb0=curOf(cfgOf(f,'现役'));
    const sr=sameRisk(B.draw.map(d=>d.k),r.draw.map(d=>d.k),SC),fl=Math.max(bs.full.mdd,-.374)-.035;
    const OWN=late(v)?EXTRA.filter(k=>k.get(cfg)!==undefined).map(k=>k.id):/^19 /.test(v)?['ccc_top.value','ccc_top.days']:/^5 /.test(v)?['ccc_bot.value','ccc_bot.days']:['engine.cap.rb','engine.cap.w','engine.cap.maxe'];
    const own=OWN.filter(i=>cc[i]).map(i=>({i,...cc[i]})),nc=Object.entries(cc).filter(([i,k])=>!OWN.includes(i)&&k.cliff&&(!cb[i]?.cliff||k.w<cb[i].w-.01)).map(([i,k])=>`${i}@${k.at} ${P(k.w)}`);
    const g=goal==='mdd'?'mdd':'sharpe',tail=mc(r).filter(x=>x<-.5).length/DR,real=s.full[g],pv=(1+r.shift.filter(x=>(g==='mdd'?x.m:x.s)>=real-1e-12).length)/(r.shift.length+1);
    const c=[sr.gain!==null&&sr.gain>1e-9,s.full.mdd>=fl-1e-9,own.every(k=>k.w>=bs.full.mdd-.065-1e-9)&&!nc.length,s.A[g]>bs.A[g]+1e-9&&s.B[g]>bs.B[g]+1e-9,tail<=.05,!only(v)||pv<=.05/tries(v)];
    const wins=r.draw.filter((d,i)=>d.f.s>B.draw[i].f.s).length/DR,wm=r.draw.filter((d,i)=>d.f.m>B.draw[i].f.m).length/DR;
    console.log(`\n${v} ${p3(s.full)} 前 ${p3(s.A)} 后 ${p3(s.B)}\n   不过：${c.map((o,i)=>o?null:i+1).filter(Boolean).join('、')||'无'} | 1 同风险年化 ${sr.gain===null?'算不出':P(sr.cagr)} 对 ${P(sr.base)} ×${sr.scale?.toFixed(2)} | 2 底线 ${P(fl)} | 3 自身 ${own.map(k=>`${k.i}@${k.at} ${P(k.w)}`).join('，')}；新断崖 ${nc.join('，')||'无'} | 5 ${P(tail)}% 最差5% ${P(quantile(mc(r),.05))} | 6 ${only(v)?`p=${pv.toFixed(4)} 错开后夏普中位 ${median(r.shift.map(x=>x.s)).toFixed(3)}`:'不适用'} | 扰动里夏普更高 ${P(wins)}% 回撤更浅 ${P(wm)}% 夏普中位 ${median(r.draw.map(d=>d.f.s)).toFixed(3)} 年化中位 ${P(median(r.draw.map(d=>d.f.c)))}`);}
}
