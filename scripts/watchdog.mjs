// 收盘前看守，由 GitHub 以外的定时任务运行：node scripts/watchdog.mjs [--dispatch]
// 直接读各上游发布的日期。上游缺数据就补跑上游，策略目标没跟上就补跑本仓库。输出一行 JSON。
// 需要已登录的 gh。只读公开页面，不改文件。
import {execFileSync} from 'node:child_process';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {embeddedJSON} from '../worker/sources.js';
import '../public/market-calendar.js';
const M=globalThis.MarketCalendar,SITE='https://chaodu211-cell.github.io/',OWNER='chaodu211-cell/';
const UPSTREAM={fit:['best-weights','daily.yml'],vix:['best-weights','daily.yml'],credit:['ccc-spread','daily.yml'],gfsi:['GFSI','update.yml']};
/** upstream: 上游现在发布到哪天；ledger: 本站账本。返回该补跑什么、该不该提醒。 */
export function plan({upstream,ledger,now}){
  const status=ledger?.status??{},fresh=M.check(upstream,now),own=status.coverage?M.check(status.coverage,now,status.checkedAt):{items:[]},S=fresh.signalDate;
  const tracked=(ledger?.strategies??[]).filter(s=>s.configSnapshot&&!s.archivedAt);
  const targets=tracked.map(s=>({name:s.name,signalDate:s.pending?.signalDate??null,provisional:!!s.pending?.provisional,halved:!!s.pending?.provisional?.halved}));
  const behind=!targets.length||targets.some(t=>(t.signalDate??'')<S||t.provisional),lagging=fresh.items.filter(x=>x.missing!==0);
  const needUpdate=behind||own.items.some(x=>x.missing!==0)||status.status==='error';
  return {signalDate:S,tradeDate:fresh.tradeDate,closeAt:M.closeAt(fresh.tradeDate),earlyClose:fresh.earlyClose,inWindow:fresh.inWindow,targets,
    missingUpstream:lagging.map(x=>M.describe(x)),upstreamRuns:[...new Set(lagging.map(x=>x.id).filter(id=>UPSTREAM[id]).map(id=>UPSTREAM[id].join('/')))],
    needUpdate,settled:!needUpdate,problems:[...new Set([...lagging.map(x=>M.describe(x)),...own.items.filter(x=>x.missing!==0).map(x=>M.describe(x)),
      ...targets.filter(t=>(t.signalDate??'')<S).map(t=>`${t.name} 目标停在 ${t.signalDate??'（无）'}，应为 ${S}`),
      ...targets.filter(t=>t.provisional).map(t=>`${t.name} 正按断更办法${t.halved?'砍半':'沿用'}`),...(status.status==='error'?status.warnings??[]:[])])]};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const gh=(...a)=>execFileSync('gh',['api',...a],{encoding:'utf8',maxBuffer:1e8}),get=async(path,json=true)=>{
    const r=await fetch(SITE+path+'?t='+Date.now(),{signal:AbortSignal.timeout(20000)});if(!r.ok)throw new Error(path+' HTTP '+r.status);return json?r.json():r.text();};
  const settle=async f=>{try{return await f();}catch(error){return {error:error.message};}};
  const [ledger,best,credit,gfsi]=await Promise.all([settle(()=>get('strategy-/forward.json')),settle(()=>get('best-weights/status.json')),
    settle(async()=>embeddedJSON(await get('ccc-spread/',false),'ALL').series.ccc.latest.date),
    settle(async()=>{const r=await fetch('https://raw.githubusercontent.com/'+OWNER+'GFSI/main/output/web/daily.csv',{signal:AbortSignal.timeout(20000)});if(!r.ok)throw new Error('HTTP '+r.status);const csv=await r.text();
      const [head,...rows]=csv.trim().split(/\r?\n/),h=head.split(','),at=k=>h.indexOf(k);
      return rows.map(x=>x.split(',')).findLast(x=>Number(x[at('mkt')])>0&&x[at('pct3y')])[at('date')];})]);
  const value=(x,f=y=>y)=>x?.error?undefined:f(x);
  const upstream={fit:value(best,x=>x.as_of),vix:value(best,x=>x.vix_through),credit:M.creditThrough(value(credit)),creditObserved:value(credit)??null,gfsi:value(gfsi)};
  const result=plan({upstream,ledger:value(ledger),now:Date.now()}),unread=Object.entries({'策略页面':ledger,'最优拟合':best,'CCC 利差':credit,GFSI:gfsi}).filter(([,x])=>x?.error).map(([k,x])=>k+' 读取失败：'+x.error);
  const dispatched=[],refused=[];
  if(process.argv.includes('--dispatch')){
    // 有上游要补跑时先跑上游，策略等它们发布后再跑（重新执行一次本脚本）。
    const runs=process.argv.includes('--final')||!result.upstreamRuns.length?(result.needUpdate||unread.length?['strategy-/daily.yml']:[]):result.upstreamRuns;
    for(const run of runs){const [repo,file]=run.split('/');try{gh('-X','POST',`repos/${OWNER}${repo}/actions/workflows/${file}/dispatches`,'-f','ref=main');dispatched.push(run);}catch(error){refused.push(run+'：'+String(error.stderr||error.message).trim().slice(0,200));}}
  }
  console.log(JSON.stringify({...result,unread,dispatched,refused},null,1));
}
