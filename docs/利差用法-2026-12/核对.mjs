// 在网站引擎源码的副本上把十九种用法各写一遍，与快速引擎逐日核对。不改 public/ 里的文件。
// 用法：node 核对.mjs ex|rv [版本号 …] [--draws N]。不写版本号就全部核对，Exeter 约 7 秒，River 约 70 秒；--draws 再随机挪动 N 组规则参数（±20%）各比一次。
// 急升和扩散的信号也在这里另算一遍，不用快速引擎里的函数。
import {readFileSync} from 'node:fs';import vm from 'node:vm';
import * as F from './快速引擎.mjs';import {V,BB_SETS,clone,settings} from './候选.mjs';
import {run,summary} from '../../scripts/robustness/lib.mjs';import {KNOBS,applyValues,jointDraws} from '../../scripts/robustness/knobs.mjs';
let s=readFileSync(new URL('../../public/custom-backtest.js',import.meta.url),'utf8');
const rep=(a,b)=>{const n=s.split(a).length-1;if(n!==1)throw new Error(n+' '+a.slice(0,90));s=s.replace(a,()=>b);};
rep("  function resolveTarget(data,cfg,t,last,explain=false){",`  const CUTS=['ccc_top','ccc_stress','ccc_above'];
  function cutsLifted(data,cfg,t){
    if(cfg.testLift==='gate')return bearGateEnsemble(data,t).active&&!(usesRevisionZero(cfg)&&data.revisionZeroWindows[t]);
    if(cfg.testLift==='heal')return data.bbReadings[t].falling&&closeAboveMa10(data,t,'QQQ')===true;
    return false;
  }
  // 除了压力以外，还有哪些日子封顶
  function extraCap(data,cfg,t,mask,r){
    const above=!!(mask&ABOVE_MASK),bottom=['blue','triangle','gfsi','ccc_bot'].includes(r?.id),m=cfg.testCap??{};
    if(cfg.testUse==='cap'&&!bottom&&data.testSg[t])return true;
    if(m.noStress)return above;
    if(r?.id===TRIANGLE.id&&m.triangle==='before')return above&&!stressSinceGfsi(data,r,t);
    if((bottom?m.bot:m.ord)==='aboveOrStress')return above;
    return cfg.gfsiAboveCapEnabled===true&&r?.id===GFSI.id&&above&&!stressSinceGfsi(data,r,t);
  }
  // 第 10 版：每套自己的 BB 均线、短均线、斜率和 QQQ 短均线
  function ownBb(data,[L,n,k,q]){
    const v=data.bbReadings.map(x=>x.value);
    const mean=(t,w)=>{if(t<w-1)return null;let u=0;for(let i=t-w+1;i<=t;i++){if(v[i]===null)return null;u+=v[i];}return Number((u/w).toFixed(12));};
    const S=v.map((_,t)=>mean(t,n));
    return {testQw:q,bbReadings:data.bbReadings.map((r,t)=>{const l=mean(t,L),m=S[t],p=S[t-k];return {...r,ma200:l,ma10:m,confirmed:l===null||r.value>l,falling:m!==null&&Number.isFinite(p)&&r.value<m&&m<p};})};
  }
  function resolveTarget(data,cfg,t,last,explain=false){`);
rep("}).filter(r=>r.active&&r.action!=='ignore').sort(","}).filter(r=>r.active&&r.action!=='ignore'&&!(CUTS.includes(r.id)&&cutsLifted(data,cfg,t))&&!(cfg.testTop&&r.id==='ccc_top'&&!(data.signals[t]&ABOVE_MASK))).sort(");
rep("cfg.gfsiAboveCapEnabled===true&&r?.id===GFSI.id&&!!(mask&ABOVE_MASK)&&!stressSinceGfsi(data,r,t)).exposure:x;","extraCap(data,cfg,t,mask,r)).exposure:x;");
rep("const gfsiAbove=cfg.gfsiAboveCapEnabled===true&&winner?.id===GFSI.id&&!!(mask&ABOVE_MASK)&&!stressSinceGfsi(data,winner,t);","const gfsiAbove=extraCap(data,cfg,t,mask,winner);");
rep("const stress=!!(data.signals[t]&(1<<7)),active=stress||gfsiAbove;","const stress=!!(data.signals[t]&(1<<7))&&!cfg.testCap?.noStress,active=stress||gfsiAbove;");
rep("const defaultAsset=cfg.asset==='momentum'?momentum.selection:cfg.asset;","const defaultAsset=cfg.testQqq===true&&(mask&ABOVE_MASK)?'QQQ':cfg.asset==='momentum'?momentum.selection:cfg.asset;");
// 第 5 版：见底当抄底信号
rep("const isBottomFishing=rule=>isBottomRule(rule?.id)&&rule.action==='scale';","const isBottomFishing=rule=>(isBottomRule(rule?.id)||rule?.id==='ccc_bot')&&rule.action==='scale';");
rep("const ruleValueMax=(id,action)=>(isBottomRule(id)&&","const ruleValueMax=(id,action)=>((isBottomRule(id)||id==='ccc_bot')&&");
rep("&&!isBottomRule(r?.id)&&rawRuleExposure(r)>0;","&&!isBottomRule(r?.id)&&r?.id!=='ccc_bot'&&rawRuleExposure(r)>0;");
rep("        : mask&(1<<i);\n      if(triggered)last[i]=t;","        : i===6&&cfg.rules[6].action!=='ignore'?data.testBot[t]:mask&(1<<i);\n      if(triggered)last[i]=t;");
rep("const gfsiSignalDate=winner?.id===GFSI.id?bottomSignalDate:null;","const gfsiSignalDate=winner?.id==='ccc_bot'?'bot '+data.dates[winner.sourceIndex]:winner?.id===GFSI.id?bottomSignalDate:null;");
// 第 11、14、16 版
rep("      if(i===BLUE_INDEX&&blueExit)enabled=last[i]>exit.blueReset;",`      if(cfg.testUse==='cut'&&r.id==='ccc_above'&&data.testSg[t])enabled=true;
      if(cfg.testUse==='flat'&&r.id==='gfsi_top')for(let k=0;k<cfg.testDays&&k<=t;k++)if(data.testSg[t-k])enabled=true;
      if(i===BLUE_INDEX&&blueExit)enabled=last[i]>exit.blueReset;`);
rep("return {...rule,label:r.label,index,sourceIndex:last[i],state:!!r.state,active:enabled};","return {...rule,...(cfg.testUse==='deeper'&&r.id==='ccc_above'&&data.testSg[t]?{value:.25}:{}),label:r.label,index,sourceIndex:last[i],state:!!r.state,active:enabled};");
// 第 10 版
rep("const members=data.ensembleMembers.map(input=>({data:{...data,...input},","const members=data.ensembleMembers.map((input,i)=>({data:{...data,...input,...(cfg.testBb?ownBb(data,cfg.testBb[i]):{})},");
rep("if(index<0||t<9)return null;","const Q=data.testQw??10;if(index<0||t<Q-1)return null;");rep("for(let i=t-8;i<=t;i++){","for(let i=t-(Q-2);i<=t;i++){");rep("return level>total/10;","return level>total/Q;");
const ctx={console,Date,Math,JSON,Number,Object,Array,Set,Map,WeakMap,Float64Array,Int8Array,Error,String,Boolean,isFinite,RegExp,Infinity,NaN,Symbol};ctx.globalThis=ctx;vm.createContext(ctx);vm.runInContext(s,ctx);const C=ctx.CustomBacktest;
const off=c=>{for(const i of ['ccc_top','ccc_stress','ccc_above'])c.rules.find(r=>r.id===i).action='ignore';};
const P={
  '现役':c=>{},
  '1 转差就限仓':c=>{off(c);c.testCap={noStress:true};c.gfsiAboveCapEnabled=false;},
  '2 只改普通多头':c=>{off(c);c.testCap={ord:'aboveOrStress'};},
  '3 只改抄底仓':c=>{c.testCap={bot:'aboveOrStress'};},
  '4 转差或压力就限仓':c=>{off(c);c.testCap={ord:'aboveOrStress',bot:'aboveOrStress'};},
  '5 见底当抄底信号':c=>{Object.assign(c.rules.find(r=>r.id==='ccc_bot'),{action:'scale',value:4,days:20,priority:94});},
  '6 闸门减仓时不叠加':c=>{c.testLift='gate';},
  '7 修复日放开减仓':c=>{c.testLift='heal';},
  '8 vix反转也限高':c=>{c.testCap={triangle:'before'};},
  '9 转差时拿QQQ':c=>{c.testQqq=true;},
  '10 River各套BB参数':c=>{c.testBb=BB_SETS;},
  '11 急升日减半':c=>{c.testUse='cut';c.testSig=d=>spikes(d,42);},
  '12 急升日封顶':c=>{c.testUse='cap';c.testSig=d=>spikes(d,42);},
  '13 高位急升算见顶':c=>{c.testUse='top';c.testSig=highs;},
  '14 高位急升清仓':c=>{c.testUse='flat';c.testDays=63;c.testSig=highs;},
  '15 急升回落抄底':c=>{Object.assign(c.rules.find(r=>r.id==='ccc_bot'),{action:'scale',value:4,days:53,priority:94});c.testUse='bottom';c.testSig=falls;},
  '16 扩散到投资级再减':c=>{c.testUse='deeper';c.testSig=d=>{const v=onDays(d,baa());return v.map((x,t)=>t>=199&&x>avg(v,t,200));};},
  '17 见顶要BB确认':c=>{c.testUse='gateTop';c.testSig=d=>{const v=onDays(d,bbObs());return v.map((x,t)=>{const m=avg(v,t,200);return m===null||x>m;});};},
  '18 压力要BB确认':c=>{c.testUse='gateStress';c.testSig=d=>{const v=onDays(d,bbObs());return v.map((x,t)=>{const p=share(v,t);return p===null||p>=95;});};},
  '19 见顶回到均线下就恢复':c=>{c.testTop=true;},
};
// 信号另算：利差取前一个交易日的读数；急升 = w 日变化在过去 252 个变化里 ≤ 当天的占到 95% 以上
const R9=x=>Math.round(x*1e9)/1e9,ccc=d=>d.dates.map((_,t)=>d.readings[t]?.[2]??null);
const avg=(v,t,n)=>{if(t<n-1)return null;let s=0;for(let i=t;i>t-n;i--){if(v[i]===null)return null;s+=v[i];}return Math.round(s/n*1e12)/1e12;};
const share=(v,t)=>{if(t<251||v[t]===null)return null;let k=0;for(let i=t;i>t-252;i--){if(v[i]===null)return null;if(v[i]<=v[t])k++;}return 100*k/252;};
const spikes=(d,w)=>{const v=ccc(d),c=v.map((x,t)=>t<w||x===null||v[t-w]===null?null:R9(x-v[t-w]));return c.map((_,t)=>(share(c,t)??0)>=95);};
const first=(on,gap)=>{let last=null;return on.map((o,t)=>{if(!o)return false;const r=last===null||t-last>gap;last=t;return r;});};
const highs=d=>{const s=spikes(d,21);return first(s.map((x,t)=>x&&d.yellowContext.qqqDrawdown52[t]!==null&&d.yellowContext.qqqDrawdown52[t]>=-.05),63);};
const falls=d=>{const s=spikes(d,42),v=ccc(d);return first(s.map((_,t)=>{const m=avg(v,t,10),p=t>=3?avg(v,t-3,10):null,q=d.yellowContext.qqqDrawdown52[t];return s.slice(Math.max(0,t-19),t+1).some(Boolean)&&m!==null&&p!==null&&v[t]<m&&m<p&&q!==null&&q<=-.1;}),20);};
const bbObs=()=>JSON.parse(readFileSync(new URL('../../public/bb-oas.json',import.meta.url),'utf8')).observations;
const baa=()=>Object.fromEntries(readFileSync(process.env.BAA10Y,'utf8').trim().split('\n').slice(1).map(l=>l.trim().split(',')).filter(a=>a[1]!==''&&a[1]!=='.').map(a=>[a[0],Number(a[1])]));
const onDays=(d,o)=>{const k=Object.keys(o).sort();let j=-1;return d.dates.map((_,t)=>{const s=d.readings[t][5];while(j+1<k.length&&k[j+1]<=s)j++;return j<0||Date.parse(s)-Date.parse(k[j])>7*864e5?null:o[k[j]];});};
// 见顶、压力的作废和“也算见顶”直接改信号位，River 的 16 套各改各的
const edit=(d,c)=>{const g=c.testSig?.(d),B={top:32,gateTop:32,gateStress:128}[c.testUse],fix=s=>s.map((v,t)=>c.testUse==='top'?(g[t]?v|B:v):g[t]?v:v&~B),x={...d,testSg:g,testBot:c.testUse==='bottom'?g:d.signals.map(v=>!!(v&64))};
  if(B){x.signals=fix(d.signals);if(d.ensembleMembers)x.ensembleMembers=d.ensembleMembers.map(m=>({...m,signals:fix(m.signals)}));}return x;};
const av=process.argv.slice(2),di=av.indexOf('--draws'),N=di<0?0:+av.splice(di,2)[1],f=av.shift(),base=settings(f);let bad=0,n=0;
const same=(k,vals)=>{const a=clone(base),b=V[k](clone(base));P[k](a);if(vals){applyValues(a,vals);applyValues(b,vals);}const sig=a.testSig;delete a.testSig;
  const x=run(C,a,{},undefined,d=>edit(d,{...a,testSig:sig})),y=F.go(b);let m=0;x.history.forEach((h,i)=>{m=Math.max(m,Math.abs(h.nav/y.nav[i]-1));});n++;if(!(m<=1e-9))bad++;return {m,q:summary(x,'2016-10-21').full};};
for(const k of Object.keys(P)){if((f==='ex'&&k.startsWith('10 '))||(av.length&&!av.includes(k.split(' ')[0])))continue;
  if(k.startsWith('16 ')&&!process.env.BAA10Y){console.log('没有设环境变量 BAA10Y，跳过第 16 版');continue;}
  const {m,q}=same(k),c=V[k](clone(base)),cfg=KNOBS.filter(o=>o.kind==='cfg'),cur=Object.fromEntries(cfg.map(o=>[o.id,o.get(c)]).filter(o=>o[1]!==undefined));
  const dr=N?jointDraws(cur,{},N,20261228,.2).map(v=>same(k,Object.fromEntries(cfg.filter(o=>o.id in v).map(o=>[o.id,v[o.id]]))).m):[];
  console.log(f,k,'| 网站引擎副本',(q.cagr*100).toFixed(1),(q.mdd*100).toFixed(1),q.sharpe.toFixed(3),'| 与快速引擎最大差',m.toExponential(1),N?`，挪动参数 ${N} 组最大差 ${Math.max(...dr).toExponential(1)}`:'');}
console.log(f,'比了',n,'次，不一致',bad);
