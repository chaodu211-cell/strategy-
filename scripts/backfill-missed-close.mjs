// One-off, audited correction of a close that traded a stale target because an upstream input
// arrived late (a data-pipeline fault, not a model decision).
//
//   node scripts/backfill-missed-close.mjs --strategy custom-exeter-15c --date 2026-12-18 \
//     --signal 2026-12-17 --reason '...'
//
// The ledger is append-only by design; this script is the one exception and leaves a trail:
// - only the registered custom strategy's LAST point can be corrected, and only to a later signal
//   day that precedes the close;
// - the target for that signal day is recomputed with the same inputs and rules as
//   scripts/daily-update.mjs, after reproducing the strategy's applied and pending targets
//   exactly from those inputs (otherwise it stops);
// - the close is revalued by advanceLedger from the archived evidence prices, and the point keeps
//   a `backfill` record with the original signal day, NAV, weights and the reason.
import {readFile,writeFile,readdir,mkdir,rename} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {advanceLedger,publicLedger} from '../lib/forward-ledger.js';
import {registeredBbInputs} from '../lib/validation-history.js';
import '../public/custom-backtest.js';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..'),C=globalThis.CustomBacktest;
const read=async p=>JSON.parse(await readFile(resolve(root,p),'utf8'));
const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const save=async(p,value)=>{const full=resolve(root,p);await mkdir(dirname(full),{recursive:true});await writeFile(full+'.tmp',JSON.stringify(value));await rename(full+'.tmp',full);};
const args=Object.fromEntries(process.argv.slice(2).reduce((a,x,i,all)=>x.startsWith('--')?[...a,[x.slice(2),all[i+1]]]:a,[]));
const dry=process.argv.includes('--dry-run');
for(const k of ['strategy','date','signal','reason'])if(!args[k])throw new Error('缺少参数 --'+k);

const config=await read('tracking/config.json');
let state=await read('tracking/state.json');
if(state.configHash!==hash(config))throw new Error('跟踪参数与账本不一致');
if(args.strategy!==config.customId)throw new Error('只能更正当前登记的自定义策略 '+config.customId);
const strategy=state.strategies.find(s=>s.id===args.strategy);
if(!strategy||strategy.archivedAt)throw new Error('策略不存在或已归档');
const point=strategy.points.at(-1),previousPoint=strategy.points.at(-2);
if(point?.date!==args.date)throw new Error(`只能更正账本最后一个收盘（${point?.date}）`);
if(!(point.signalDate<args.signal&&args.signal<args.date))throw new Error('更正的信号日须晚于原信号日、早于收盘日');
if(point.backfill)throw new Error('该收盘已更正过');
if(!previousPoint)throw new Error('缺少前一收盘');

// Inputs exactly as daily-update.mjs reads them.
const [panel,prior,gfsiSignals,breadthSignals,bbOas,revisionZero]=await Promise.all([
  read('public/custom-inputs.json'),read('public/daily-live.json'),read('public/gfsi-signals.json').catch(()=>null),
  read('public/breadth-signals.json').catch(()=>null),read('public/bb-oas.json').catch(()=>null),read('public/revision-zero.json').catch(()=>null)]);
const vixTermRelease=prior?.vixTermRelease??await read('public/vix-term-release.json');
const extra=state.customRows||[];
for(const r of extra){panel.dates.push(r.date);panel.returns.push(r.returns);panel.costs.push(r.costs);panel.tradable.push(r.tradable);panel.signals.push(r.signals);panel.yellowContext.tdc.push(r.tdc);panel.yellowContext.qqqDrawdown52.push(r.dd52);}
// Same pinned defaults as daily-update.mjs for registered v1 rules.
const registered={cccAboveBbConfirmEnabled:false,cccStressBbReleaseEnabled:false,revisionZeroGateReleaseEnabled:false,gfsiAboveCapEnabled:false,blueCappedCompareEnabled:false,...config.custom,rules:config.custom.rules.map(r=>r.id==='blue'?{...r,onlyIfNotLower:r.onlyIfNotLower??false}:r.id==='ccc_top'?{...r,stackWithCredit:r.stackWithCredit??false}:r.id==='yellow'?{...r,unlock:{...r.unlock,blueEnabled:r.unlock?.blueEnabled??false}}:r)};
if(C.usesTriangle(registered))panel.vixTermRelease=vixTermRelease;
if(C.usesGfsi(registered))panel.gfsiSignals=gfsiSignals;
if(C.usesBreadth(registered))panel.breadthSignals=breadthSignals;
if(C.usesDgs30(registered)){
  panel.dgs30=(await read('public/dgs30.json')).yieldsBp;
  const lagDates=panel.dates.slice(panel.dates.length-extra.length-1,-1);
  extra.forEach((row,i)=>{if(Number.isInteger(row.dgs30LagBp))panel.dgs30[lagDates[i]]=row.dgs30LagBp;else if(!Object.hasOwn(panel.dgs30,lagDates[i]))panel.dgs30[lagDates[i]]=null;});
}
function targetAt(signalDate){
  const end=panel.dates.indexOf(signalDate);
  if(end<0)throw new Error('信号行不存在 '+signalDate);
  const cut=structuredClone({...panel,vixTermRelease:undefined,gfsiSignals:undefined,breadthSignals:undefined});
  for(const k of ['dates','returns','costs','tradable','signals'])cut[k]=cut[k].slice(0,end+1);
  for(const k of ['tdc','qqqDrawdown52'])cut.yellowContext[k]=cut.yellowContext[k].slice(0,end+1);
  cut.meta.end=signalDate;
  if(C.usesTriangle(registered)){cut.vixTermRelease=panel.vixTermRelease;if(!C.hasTriangleCoverage(cut.vixTermRelease,signalDate))throw new Error('vix反转未覆盖 '+signalDate);}
  if(C.usesGfsi(registered)){cut.gfsiSignals=panel.gfsiSignals;if(!C.hasGfsiCoverage(cut.gfsiSignals,signalDate))throw new Error('GFSI 未覆盖 '+signalDate);}
  if(C.usesBreadth(registered)){cut.breadthSignals=panel.breadthSignals;if(!C.hasBreadthCoverage(cut.breadthSignals,signalDate))throw new Error('宽度背离未覆盖 '+signalDate);}
  const rows=extra.filter(r=>r.date<=signalDate);
  const source=registeredBbInputs(cut,registered,rows,prior?.customHistory,bbOas,{deferOnMissingCoverage:true});
  if(!source)throw new Error('BB 利差未覆盖 '+signalDate);
  const custom=C.validate({...registered,end:signalDate},source);
  if(!revisionZero)custom.revisionZeroGateReleaseEnabled=false;
  const inputs=C.withRevisionZeroInputs(source,custom,revisionZero),memory=C.RULES.map(()=>-1e9);
  const last=cut.dates.length-1;let latest;
  for(let t=0;t<=last;t++)latest=C.resolveTarget(inputs,custom,t,memory,t===last);
  return C.publishedTarget(inputs,last,latest,hash(config.custom));
}
const same=(a,b)=>[...new Set([...Object.keys(a),...Object.keys(b)])].every(s=>Math.abs((a[s]||0)-(b[s]||0))<1e-9);
// Reproduce what the ledger actually recorded before trusting a recomputed target.
const checks=[strategy.applied,strategy.pending].filter(t=>t&&t.signalDate!==args.signal);
for(const t of checks){
  const again=targetAt(t.signalDate);
  if(!same(again.weights,t.weights)||again.configVersion!==t.configVersion)
    throw new Error(`现有输入无法复现已记录目标 ${t.signalDate}：${JSON.stringify(again.weights)} ≠ ${JSON.stringify(t.weights)}`);
}
const corrected=targetAt(args.signal);

// Prices, costs and tradability for the two closes, from the archived evidence the ledger used.
const evidenceFiles=(await readdir(resolve(root,'tracking/evidence'))).sort().reverse();
let marketRows=null,evidenceFile=null;
for(const f of evidenceFiles){
  const rows=(await read('tracking/evidence/'+f)).marketRows||[];
  const a=rows.find(r=>r.date===previousPoint.date),b=rows.find(r=>r.date===args.date);
  if(a&&b){marketRows=[a,b];evidenceFile=f;break;}
}
if(!marketRows)throw new Error('存档中找不到两日行情');

const original={signalDate:point.signalDate,nav:point.nav,weights:point.weights,fees:point.fees,rebalanced:point.rebalanced,sourceHash:point.sourceHash,observedAt:point.observedAt};
const keepPending=strategy.pending&&strategy.pending.signalDate>args.signal?strategy.pending:null;
const correctedAt=new Date().toISOString();
// Roll the strategy back to the previous close, and queue the target it should have traded.
strategy.points.pop();
strategy.lastDate=previousPoint.date;
strategy.amounts=Object.fromEntries(Object.entries(previousPoint.weights).map(([s,w])=>[s,w*previousPoint.nav]));
// The target is treated as observed just before the close it should have traded at; the real
// observation time is kept in the backfill record.
const closeAt=marketRows[1].closeAt;
strategy.pending={...corrected,observedAt:new Date(Date.parse(closeAt)-1000).toISOString(),backfilledAt:correctedAt};
const others=state.strategies.filter(s=>s!==strategy);
state=advanceLedger({...state,strategies:[strategy]},marketRows,{observedAt:correctedAt,sourceHash:point.sourceHash});
const fixed=state.strategies[0];
const newPoint=fixed.points.at(-1);
if(newPoint.date!==args.date||newPoint.signalDate!==args.signal)throw new Error('重算收盘失败');
newPoint.backfill={reason:args.reason,correctedAt,evidence:'tracking/evidence/'+evidenceFile,original};
if(keepPending)fixed.pending=keepPending;else delete fixed.pending;
const order=(await read('tracking/state.json')).strategies.map(s=>s.id);
state.strategies=[...others,fixed].sort((a,b)=>order.indexOf(a.id)-order.indexOf(b.id));
console.log(JSON.stringify({strategy:args.strategy,date:args.date,verified:checks.map(t=>t.signalDate),
  before:{signalDate:original.signalDate,nav:original.nav,weights:original.weights,fees:original.fees},
  after:{signalDate:newPoint.signalDate,nav:newPoint.nav,weights:newPoint.weights,fees:newPoint.fees,rebalanced:newPoint.rebalanced},
  pending:fixed.pending?.signalDate??null},null,1));
if(!dry){
  const validation=(await read('public/forward.json').catch(()=>null))?.validation;
  await save('tracking/state.json',state);
  await save('public/forward.json',{...publicLedger(state,state.lastCheck),...(validation?{validation}:{})});
}
