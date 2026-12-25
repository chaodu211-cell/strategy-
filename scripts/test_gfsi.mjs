import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {advanceLedger,queueTargets} from '../lib/forward-ledger.js';
import {gfsiSignalSnapshot} from '../worker/sources.js';
import '../public/custom-backtest.js';

const C=globalThis.CustomBacktest;
const dates=['2024-01-02','2024-01-03','2024-01-04','2024-01-05','2024-01-08','2024-01-09','2024-01-10','2024-01-11'];
const [start,signal,warning]=[dates[1],dates[2],dates[5]];
const end=dates.at(-1);
const revision='a'.repeat(40);
const snapshot=gfsiSignalSnapshot(revision,
  `date,pct3y,mkt\n${signal},50,12000\n${end},20,12500\n2024-01-12,,\n`,
  `date,kind,why,close,how\n${signal},底部信号,恐慌,12000,回算\n${dates[3]},顶部预警,宽度+利率,12000,回算\n${end},再报底,恐慌,12500,回算\n`,{through:end});
assert.deepEqual(snapshot,{sourceRevision:revision,through:end,events:{[signal]:true},restarts:{[end]:true},tops:{[dates[3]]:true}});
{
  const daily=`date,pct3y,mkt\n${signal},50,12000\n${end},20,12500\n`,rows=`date,kind,why\n${signal},底部信号,恐慌\n${dates[3]},顶部预警,利率\n`;
  assert.equal(gfsiSignalSnapshot(revision,daily,rows,{through:warning}).through,warning,'信号没算到的日子不算覆盖');
  assert.throws(()=>gfsiSignalSnapshot(revision,daily,rows,{through:signal}),/超出/);
  assert.throws(()=>gfsiSignalSnapshot(revision,daily,rows,{}),/through/);
  assert.throws(()=>gfsiSignalSnapshot(revision,daily,`date,kind,why\n${signal},底部信号,恐慌\n`,{through:end}),/缺少底或顶/);
}
const published=JSON.parse(await readFile(new URL('../public/gfsi-signals.json',import.meta.url),'utf8'));
assert(C.hasGfsiCoverage(published,'2026-10-22'));
assert.ok(Object.keys(published.events).length > 0);
for(const list of [published.events,published.restarts,published.tops])assert.ok(Object.keys(list).length>0&&Object.keys(list).every(date=>date>='2007-01-01'&&date<=published.through));

const panel={
  schemaVersion:1,meta:{start:dates[0],end,inputHash:'fixture'},dates,
  signalTypes:C.RULES.slice(0,9).map(rule=>rule.id),
  symbols:[{symbol:'QQQ',underlying:'QQQ',leverage:1},{symbol:'TQQQ',underlying:'QQQ',leverage:3},{symbol:'PSQ',underlying:'QQQ',leverage:-1},{symbol:'BIL',underlying:'BIL',leverage:0}],
  returns:dates.map(()=>[0,0,0,0]),costs:dates.map(()=>[0,0,0,0]),tradable:dates.map(()=>15),
  signals:dates.map(date=>date===warning?1:0),readings:dates.map(()=>null),
  yellowContext:{tdc:dates.map(()=>null),qqqDrawdown52:dates.map(()=>null)},
  gfsiSignals:snapshot
};
const base={...C.defaults(),start,end,band:.25,rules:C.defaults().rules.map(rule=>({...rule,action:'ignore'}))};
const config=(action,value,extra={})=>({...base,rules:base.rules.map(rule=>rule.id==='gfsi'?{...rule,action,value,days:1,...extra}:rule)});
const after=C.run(panel,config('scale',1.1));
const points=after.details.points;
assert.deepEqual(after.gfsiDates,[signal]);
assert.deepEqual(after.audit.gfsiSignalDates,[signal]);
assert.equal(points[signal].winningRule,null);
assert.equal(points[dates[3]].winningRule,'gfsi');
assert.equal(points[dates[3]].signalDate,signal);
assert.equal(points[dates[3]].gfsiSignalDate,signal);
assert.equal(points[dates[3]].rebalanced,true);
assert.ok(Math.abs(points[dates[3]].exposure-1.1)<1e-10);
assert.equal(points[dates[4]].winningRule,null);
assert.equal(C.run(panel,config('scale',4)).details.points[dates[3]].targetCash,1-4/3);
for(const [action,value,expected] of [['long',2,2],['short',1,-1],['flat',0,0]]){
  const point=C.run(panel,config(action,value)).details.points[dates[3]];
  assert.equal(point.winningRule,'gfsi');
  assert.equal(point.targetExposure,expected);
}
const warned=C.run(panel,config('scale',2,{exitOnWarning:true})).details.points;
assert.equal(warned[warning].winningRule,'gfsi');
assert.deepEqual(warned[dates[6]].warningExit.rules,['gfsi']);
assert.equal(warned[dates[6]].winningRule,null);
const both={...config('scale',1.1),rules:config('scale',1.1).rules.map(rule=>
  rule.id==='triangle'?{...rule,action:'scale',value:2}:rule)};
const vix={through:end,events:{[signal]:{blue_date:dates[0],wait:2,s41:1}}};
assert.equal(C.run({...panel,vixTermRelease:vix},both).details.points[dates[3]].winningRule,'triangle');
const higher={...both,rules:both.rules.map(rule=>rule.id==='gfsi'?{...rule,priority:86}:rule)};
assert.equal(C.run({...panel,vixTermRelease:vix},higher).details.points[dates[3]].winningRule,'gfsi');
assert.equal(C.validate({...base,rules:base.rules.filter(rule=>rule.id!=='gfsi')}).rules.at(-1).action,'ignore');
assert.throws(()=>C.run({...panel,gfsiSignals:null},config('scale',1)),/GFSI.*覆盖/);
// A red-edge mark restarts the window from the mark: open, expired, or closed by a warning exit.
const restartRun=(restart,extra={})=>C.run({...panel,gfsiSignals:{...snapshot,events:{[dates[1]]:true},restarts:{[restart]:true}}},
  {...config('scale',1.1),start:dates[1],rules:config('scale',1.1).rules.map(rule=>rule.id==='gfsi'?{...rule,days:3,...extra}:rule)}).details.points;
const restarted=restartRun(dates[3]);
assert.equal(restarted[dates[6]].winningRule,'gfsi');
assert.equal(restarted[dates[6]].gfsiSignalDate,dates[3]);
assert.equal(restarted[dates[7]].winningRule,null);
const expired=restartRun(dates[5]);
assert.equal(expired[dates[5]].winningRule,null);
assert.equal(expired[dates[6]].winningRule,'gfsi');
assert.equal(expired[dates[6]].gfsiSignalDate,dates[5]);
const exitedRestart=restartRun(dates[6],{days:6,exitOnWarning:true});
assert.deepEqual(exitedRestart[dates[6]].warningExit.rules,['gfsi']);
assert.equal(exitedRestart[dates[7]].winningRule,'gfsi');
assert.equal(exitedRestart[dates[7]].gfsiSignalDate,dates[6]);
const extension={inputHash:'fixture',baseEnd:dates[4],signalThrough:end,
  rows:dates.slice(5).map(date=>({date,returns:[0,0,0,0],costs:[0,0,0,0],tradable:15}))};
const historical={...panel,meta:{...panel.meta,end:dates[4]},
  ...Object.fromEntries(['dates','returns','costs','tradable','signals','readings'].map(key=>[key,panel[key].slice(0,5)])),
  yellowContext:{tdc:dates.slice(0,5).map(()=>null),qqqDrawdown52:dates.slice(0,5).map(()=>null)}};
const extended=C.extendInputs(historical,extension,null,null,config('scale',1.1),{...snapshot,through:warning,restarts:{}});
assert.equal(extended.signalThrough,warning);
assert.equal(C.run(extended,config('scale',1.1)).details.points[end].signalDate,warning);
const market=dates.slice(1,5).map(date=>({date,closeAt:date+'T21:00:00Z',prices:{TQQQ:100,BIL:100},costs:{TQQQ:0,BIL:0},tradable:{TQQQ:true,BIL:true}}));
const paper={startDate:start,strategies:[{id:'g',lastDate:start,amounts:{TQQQ:1/3,BIL:2/3},points:[],band:.25}]};
const target=C.publishedTarget(panel,2,C.resolveTarget(panel,C.validate(config('scale',1.1),panel),2,C.RULES.map(()=>-1e9)),'version');
assert.equal(target.gfsiSignalDate,signal);
const live=advanceLedger(queueTargets(paper,{g:target},dates[3]+'T22:00:00Z'),market,{observedAt:dates[4]+'T22:00:00Z'});
assert.deepEqual(live.strategies[0].points.map(point=>point.rebalanced),[false,false,true]);
// 顶：每个亮灯日重新起算；按优先级与底竞争；缺这条规则或不响应时，结果和没有顶时逐日相同。
{
  const lit={...snapshot,events:{[dates[1]]:true},restarts:{},tops:{[dates[2]]:true,[dates[4]]:true}},quiet={...panel,signals:dates.map(()=>0),gfsiSignals:lit};
  const set=(rule,days,priority)=>({...config('scale',1.1,{days:7}),start:dates[1],rules:config('scale',1.1,{days:7}).rules.map(r=>r.id==='gfsi_top'?{...r,action:rule,value:rule==='flat'?0:1,days,priority}:r)});
  const won=cfg=>Object.values(C.run(quiet,cfg).details.points).map(p=>p.winningRule);
  assert.deepEqual(won(set('flat',2,86)),[null,'gfsi','gfsi_top','gfsi_top','gfsi_top','gfsi_top','gfsi'],'亮灯次日清仓，最后亮灯日起算 2 天到期');
  assert.deepEqual(won(set('flat',2,84)),[null,...Array(6).fill('gfsi')],'优先级低于底时不清仓');
  const off=C.run(quiet,set('ignore',2,86)),without={...set('ignore',2,86)};without.rules=without.rules.filter(r=>r.id!=='gfsi_top');
  assert.deepEqual(C.run({...quiet,gfsiSignals:{...lit,tops:undefined}},without).history,off.history);
  assert.equal(off.audit.gfsiTopDates,undefined);assert.deepEqual(C.run(quiet,set('flat',2,86)).audit.gfsiTopDates,[dates[2],dates[4]]);
  assert.deepEqual(off.gfsiTopDates,[dates[2],dates[4]]);
  assert.throws(()=>C.run({...quiet,gfsiSignals:{...lit,tops:undefined}},set('flat',2,86)),/没有顶/);
}
console.log('GFSI: published bottom and top signals, independent settings and exit, next eligible close, financing and coverage verified.');
