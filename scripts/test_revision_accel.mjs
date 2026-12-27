// 加速灯：生效日、缺读数沿用、亮灭各一次性调仓、与闸门和其他规则的先后、账本一致、旧版本不受影响。
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {advanceLedger,queueTargets} from '../lib/forward-ledger.js';
import {registeredRevisionInputs} from '../lib/validation-history.js';
import {revisionSummary} from '../lib/upstream-summary.js';
import '../public/custom-backtest.js';

const C=globalThis.CustomBacktest,read=file=>JSON.parse(readFileSync(new URL('../'+file,import.meta.url)));
const dates=Array.from({length:130},(_,i)=>new Date(Date.UTC(2024,0,2+i))).filter(d=>d.getUTCDay()%6).map(d=>d.toISOString().slice(0,10));
// 每行：周五、13 周纯修正、8 周二阶导、是否拼接。
const asset={commitSHA:'a'.repeat(40),htmlSHA256:'b'.repeat(64),through:'2024-02-23',weekly:[
  ['2024-01-05',1,-1,0],     // 二阶导为负，灭
  ['2024-01-12',1,1,0],      // 亮
  ['2024-01-19',null,null,0],// 没有读数，沿用
  ['2024-01-26',.5,.2,0],
  ['2024-02-02',-1,1,0],     // 纯修正为负，灭
  ['2024-02-09',1,null,0],   // 二阶导沿用上周的 1，亮
  ['2024-02-16',1,-1,0],     // 灭
  ['2024-02-23',2,1,0]]};    // 亮；之后周报停更
const panel={schemaVersion:1,meta:{start:dates[0],end:dates.at(-1),inputHash:'fixture'},dates,signalTypes:C.RULES.slice(0,9).map(r=>r.id),
  symbols:[{symbol:'QQQ',underlying:'QQQ',leverage:1},{symbol:'TQQQ',underlying:'QQQ',leverage:3},{symbol:'PSQ',underlying:'QQQ',leverage:-1},{symbol:'BIL',underlying:'BIL',leverage:0}],
  returns:dates.map(()=>[0,0,0,0]),costs:dates.map(()=>[0,0,0,0]),tradable:dates.map(()=>15),signals:dates.map(()=>0),readings:dates.map(()=>null),
  yellowContext:{tdc:dates.map(()=>null),qqqDrawdown52:dates.map(()=>null)}};
const defaults=C.defaults(),quiet=defaults.rules.map(r=>({...r,action:'ignore'}));
const config=(value,extra=[])=>({...defaults,start:dates[1],end:dates.at(-1),baseExposure:3,band:.25,
  rules:quiet.map(r=>r.id==='rev_accel'?{...r,action:'long',value}:extra.find(x=>x.id===r.id)??r)});
const next=date=>dates[dates.indexOf(date)+1];

// --- 亮灯日：周报日之后第一个交易日起；没有读数沿用，最多 5 周，停更也一样 ---
const cfg=config(3.3),data=C.withRevisionInputs(panel,cfg,asset);
const runs=[['2024-01-15','2024-02-02'],['2024-02-12','2024-02-16'],['2024-02-26','2024-04-05']];
const lit=date=>runs.some(([a,b])=>date>=a&&date<=b);
assert.deepEqual(data.revisionAccel.map(Boolean),dates.map(lit));
assert.deepEqual(data.revisionAccel[dates.indexOf('2024-02-12')],{reportDate:'2024-02-09',x13:1,a8:1});
{
  const gap={...asset,weekly:asset.weekly.map((r,i)=>i<2?r:[r[0],null,null,0])},states=C.withRevisionInputs(panel,cfg,gap).revisionAccel;
  assert.equal(dates.findLast((_,i)=>states[i]),'2024-02-23','01-12 的读数再沿用 5 期，到 02-16 那期管的最后一天');
}

// --- 亮灯和熄灯的次日都一次调到目标；中间不动。差 10 个百分点，在 25 的带内，没有这条规则就不会成交 ---
const result=C.run(data,cfg),points=result.details.points,trades=Object.entries(points).filter(([,p])=>p.rebalanced).map(([d,p])=>[d,p.targetExposure]);
const expected=runs.flatMap(([a,b])=>[[next(a),3.3],[next(next(b)),3]]);
assert.deepEqual(trades.map(([d])=>d),expected.map(([d])=>d));
trades.forEach(([,x],i)=>assert.ok(Math.abs(x-expected[i][1])<1e-9));
assert.equal(result.audit.revAccelDays,dates.filter(lit).length);
assert.deepEqual(result.audit.revisionZero,{commitSHA:asset.commitSHA,htmlSHA256:asset.htmlSHA256,through:asset.through});
const on=points[next('2024-01-15')];
assert.equal(on.winningRule,'rev_accel');assert.equal(on.revAccelSignalDate,'2024-01-15');
assert.ok(on.reasons.some(t=>t==='加速灯：指定多头敞口 3.3×。周报 2024-01-12 的 13 周纯修正 +1%、8 周二阶导 +1% 都大于 0，条件保持时生效；优先级 65。'));
assert.ok(on.reasons.some(t=>t.startsWith('加速灯融资持有：TQQQ')));

// --- 与其他规则：压过 CCC 见顶（60），让位给 CCC 高于均线（80） ---
{
  const others=[{id:'ccc_top',action:'scale',value:.7,days:3,priority:60,stackWithCredit:false},{id:'ccc_above',action:'scale',value:.5,days:1,priority:80}];
  const at=dates.indexOf('2024-01-22'),bits=C.RULES.slice(0,9).map(r=>r.id),signals=panel.signals.slice();
  signals[at]|=1<<bits.indexOf('ccc_top');signals[at+1]|=1<<bits.indexOf('ccc_above');
  const p=C.run({...data,signals},config(4,others)).details.points;
  assert.equal(p[dates[at+1]].winningRule,'rev_accel');
  assert.equal(p[dates[at+2]].winningRule,'ccc_above');assert.equal(p[dates[at+2]].targetExposure,1.5);
  assert.equal(p[dates[at+3]].winningRule,'rev_accel');
}
// --- 熊市闸门照常缩减 ---
{
  const days=Array.from({length:740},(_,i)=>new Date(Date.UTC(2021,6,1+i))).filter(d=>d.getUTCDay()%6).map(d=>d.toISOString().slice(0,10)),fill=v=>days.map(()=>v);
  const falling={...panel,meta:{start:days[0],end:days.at(-1),inputHash:'falling'},dates:days,returns:days.map(()=>[-.003,-.009,.003,0]),costs:fill([0,0,0,0]),tradable:fill(15),
    signals:fill(0),readings:fill(null),yellowContext:{tdc:fill(null),qqqDrawdown52:fill(null)}};
  const report=new Date(Date.UTC(2023,4,5)).toISOString().slice(0,10),light={...asset,weekly:[[report,1,1,0]]};
  for(const bearGateMethod of ['ensemble','ma200']){
    const gated={...config(4),start:days[1],end:days.at(-1),bearGateEnabled:true,bearGateMethod};
    const p=C.run(C.withRevisionInputs(falling,gated,light),gated).details.points[days[days.findIndex(d=>d>report)+1]];
    assert.equal(p.winningRule,'rev_accel');assert.equal(p.bearGate.applied,true);
    assert.ok(Math.abs(p.targetExposure-4*p.bearGate.multiplier)<1e-9);assert.ok(p.targetExposure<4);
  }
}

// --- 账本与回测同日成交 ---
const publish=(source,settings)=>{const valid=C.validate({...settings,end:source.meta.end},source),list=C.targetSeries(source,valid,dates.length-1,true);return list.map((t,i)=>C.publishedTarget(source,i,t,'v'));};
function ledger(targets,band){
  const market=dates.map(date=>({date,closeAt:date+'T21:00:00Z',prices:{TQQQ:100,BIL:100},costs:{TQQQ:0,BIL:0},tradable:{TQQQ:true,BIL:true}}));
  let state={startDate:dates[1],strategies:[{id:'a',lastDate:dates[1],amounts:{...targets[0].weights},points:[],band,pending:null,applied:targets[0]}]};
  for(let i=2;i<dates.length;i++){
    state=queueTargets(state,{a:targets[i-1]},dates[i-1]+'T22:00:00Z');
    state=advanceLedger(state,market.slice(0,i+1),{observedAt:dates[i]+'T22:00:00Z',sourceHash:'x'});
  }
  return state.strategies[0].points.filter(p=>p.rebalanced).map(p=>p.date);
}
assert.deepEqual(ledger(publish(data,cfg),cfg.band),expected.map(([d])=>d));
// 16 套平均：同一份周报，亮灭同样直接调仓。
{
  const id=read('public/river-sets.json').id,river={...cfg,band:.1,ensemble:{id,scale:.85}};
  const source={...data,ensembleMembers:Array.from({length:16},()=>({signals:data.signals}))},r=C.run(source,river);
  assert.deepEqual(Object.entries(r.details.points).filter(([,p])=>p.rebalanced).map(([d])=>d),expected.map(([d])=>d));
  assert.equal(r.audit.revAccelDays,dates.filter(lit).length);
  const targets=publish(source,river);
  assert.deepEqual(ledger(targets,river.band),expected.map(([d])=>d));
  assert.ok(targets[dates.indexOf('2024-01-15')].reasons.some(t=>t.startsWith('加速灯亮：周报 2024-01-12')));
  // 依据里说清是加速灯带来的变化。
  const context={window:{}};
  for(const f of ['strategy-copy.js','position-explain.js'])vm.runInNewContext(readFileSync(new URL('../public/'+f,import.meta.url),'utf8'),context);
  const S=context.window.StrategyCopy,at=i=>r.details.points[dates[i]].ensemble,i=dates.indexOf(next('2024-01-15')),j=dates.indexOf(expected[1][0]);
  const lights=S.causes(at(i-1),at(i)),off=S.causes(at(j-1),at(j));
  assert.equal(S.causeText(lights.list[0]),'加速灯亮起（周报 2024-01-12：13 周纯修正 +1%，8 周二阶导 +1%）：新增 16 套改按加速灯目标（3× → 3.3×），平均 +0.3×；目前共 16 套');
  assert.equal(S.causeText(off.list[0]),'加速灯熄灭：新增 16 套恢复常态仓位（3.3× → 3×），平均 −0.3×');
  assert.ok(lights.list[0].attack&&off.list[0].attack);
  // 样本外面板：目标敞口、规则和调仓原因。
  const flat=d=>({...points[d],date:d,weights:{TQQQ:points[d].exposure/3,BIL:1-points[d].exposure/3}}),day=next('2024-01-15');
  const html=context.window.PositionExplain.render(flat(day),flat('2024-01-15'),{config:cfg,isCustom:true,band:.25,lastTrade:{point:flat('2024-01-15'),date:'2024-01-15'}});
  assert.match(html,/加速灯 3\.3×/);assert.match(html,/按规则不看再平衡带，收盘直接调仓/);
}

// --- 缺数据、旧版本 ---
assert.throws(()=>C.run(panel,cfg),/缺少盈利修正周度数据/);
const plain={...cfg,rules:cfg.rules.filter(r=>r.id!=='rev_accel')};
assert.equal(C.usesRevisionAccel(plain),false);assert.equal(C.withRevisionInputs(panel,plain,null),panel);
assert.deepEqual(C.run(panel,plain).history,C.run(data,{...plain,rules:quiet}).history,'没有这条规则的旧版本与不响应相同');
const missing=registeredRevisionInputs(panel,{...cfg,bearGateEnabled:true,revisionZeroGateReleaseEnabled:true},null);
assert.equal(missing.inputs,panel);assert.equal(C.usesRevisionAccel(missing.settings)||C.usesRevisionZero(missing.settings),false,'周报缺失时按没有信号处理');
assert.equal(C.usesRevisionAccel(cfg),true,'不改动登记的配置');

// --- 页面读数与引擎同一判断 ---
const summary=through=>revisionSummary({...asset,weekly:asset.weekly.filter(r=>r[0]<=through)},dates.filter(d=>d<=through)).accel;
assert.deepEqual(summary('2024-01-19'),{on:true,since:'2024-01-12',last:null});
assert.deepEqual(summary('2024-02-02'),{on:false,since:null,last:'2024-01-26'});
assert.deepEqual(revisionSummary(asset,dates.filter(d=>d<='2024-04-05')).accel,{on:true,since:'2024-02-23',last:null});
assert.deepEqual(revisionSummary(asset,dates.filter(d=>d<='2024-04-08')).accel,{on:false,since:null,last:'2024-02-23'},'停更超过 5 周');

// --- 真实数据：亮灯天数和回测落在登记时的范围内（周报历史可能小幅订正，所以只核对范围） ---
{
  const registered=read('tracking/config.json').custom,real=read('public/custom-inputs.json'),live=read('public/daily-live.json');
  // 只核对加速灯：空仓日的做空规则（财报季灯、受伤做空）先去掉，换了登记版本也不影响。
  const settings={...registered,rules:[...registered.rules.filter(r=>!['rev_accel','season','season_hurt'].includes(r.id)),{id:'rev_accel',action:'long',value:4,days:1,priority:65}]};
  const source=C.extendInputs(real,null,read('public/dgs30.json'),live.vixTermRelease,settings,read('public/gfsi-signals.json'),read('public/bb-oas.json'),read('public/revision-zero.json'),read('public/breadth-signals.json'));
  const {metrics:m,audit}=C.run(source,{...settings,end:source.meta.end});
  assert.ok(m.cagr>1.18&&m.cagr<1.30&&m.mdd>-.42&&m.mdd<-.36,JSON.stringify(m));
  assert.ok(audit.revAccelDays>370&&audit.revAccelDays<440,'亮灯天数 '+audit.revAccelDays);
}
console.log('Revision light: effective day, 5-week carry, one-time trades both ways, priority, bear gate, ledger, averaging and missing data verified.');
