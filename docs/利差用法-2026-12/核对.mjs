// 在网站引擎源码的副本上把十种用法各写一遍，与快速引擎逐日核对。不改 public/ 里的文件。用法：node 核对.mjs ex|rv（约 10 秒 / 40 秒）
import {readFileSync} from 'node:fs';import vm from 'node:vm';
import * as F from './快速引擎.mjs';import {V,BB_SETS,clone,settings} from './候选.mjs';
import {run,summary} from '../../scripts/robustness/lib.mjs';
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
rep("}).filter(r=>r.active&&r.action!=='ignore').sort(","}).filter(r=>r.active&&r.action!=='ignore'&&!(CUTS.includes(r.id)&&cutsLifted(data,cfg,t))).sort(");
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
};
const f=process.argv[2],base=settings(f);let bad=0;
for(const [k,fn] of Object.entries(P)){if(f==='ex'&&k.startsWith('10 '))continue;
  const a=clone(base);fn(a);const x=run(C,a,{},undefined,d=>({...d,testBot:d.signals.map(v=>!!(v&64))})),y=F.go(V[k](clone(base)));let m=0;x.history.forEach((h,i)=>{m=Math.max(m,Math.abs(h.nav/y.nav[i]-1));});const q=summary(x,'2016-10-21').full;if(m>1e-9)bad++;
  console.log(f,k,'| 网站引擎副本',(q.cagr*100).toFixed(1),(q.mdd*100).toFixed(1),q.sharpe.toFixed(3),'| 与快速引擎最大差',m.toExponential(1));}
console.log(f,'不一致的版数',bad);
