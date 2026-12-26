// 财报季灯：只把空仓换成做空、按信号日所在月份看灯、有仓位和亮灯时不动、与闸门和封顶的先后、账本一致、说明文字、旧版本不受影响。
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {advanceLedger,queueTargets} from '../lib/forward-ledger.js';
import {registeredRevisionInputs} from '../lib/validation-history.js';
import {revisionSummary} from '../lib/upstream-summary.js';
import {parseRevisionZero,refreshRevisionZero,validateRevisionZeroAsset} from './revision-zero.mjs';
import '../public/custom-backtest.js';

const C=globalThis.CustomBacktest,read=file=>JSON.parse(readFileSync(new URL('../'+file,import.meta.url)));
const weekdays=(from,to)=>{const out=[];for(let t=Date.parse(from);t<=Date.parse(to);t+=864e5)if(new Date(t).getUTCDay()%6)out.push(new Date(t).toISOString().slice(0,10));return out;};
const dates=weekdays('2024-01-02','2024-06-28'),bits=C.RULES.slice(0,9).map(r=>r.id);
// 2 月灭、3 月亮、4 月灭、5 月灭；6 月没有读数。
const season={rows:[['2024-01',1,1.2,5,-.3],['2024-02',0,.1,5,-.3],['2024-03',1,.9,8,.4],['2024-04',0,.2,8,.4],['2024-05',0,.3,2,-.8]]};
const asset={commitSHA:'a'.repeat(40),htmlSHA256:'b'.repeat(64),through:'2024-05-03',weekly:[['2024-01-05',1,-1,0]],season};
const symbols=[{symbol:'QQQ',underlying:'QQQ',leverage:1},{symbol:'TQQQ',underlying:'QQQ',leverage:3},{symbol:'PSQ',underlying:'QQQ',leverage:-1},{symbol:'SQQQ',underlying:'QQQ',leverage:-3},{symbol:'BIL',underlying:'BIL',leverage:0}];
const fixture=(days,extra={})=>({schemaVersion:1,meta:{start:days[0],end:days.at(-1),inputHash:'fixture'},dates:days,signalTypes:bits,symbols,
  returns:days.map(()=>[0,0,0,0,0]),costs:days.map(()=>[0,0,0,0,0]),tradable:days.map(()=>31),signals:days.map(()=>0),readings:days.map(()=>null),
  yellowContext:{tdc:days.map(()=>null),qqqDrawdown52:days.map(()=>null)},...extra});
const defaults=C.defaults(),quiet=defaults.rules.map(r=>({...r,action:'ignore'}));
const config=(value,extra=[],over={})=>({...defaults,start:dates[1],end:dates.at(-1),baseExposure:3,band:.05,
  rules:quiet.map(r=>r.id==='season'?{...r,action:'short',value}:extra.find(x=>x.id===r.id)??r),...over});
const next=date=>dates[dates.indexOf(date)+1],on=(list,id)=>dates.map(d=>list.some(([a,b])=>d>=a&&d<=b)?1<<bits.indexOf(id):0);
// 实心红点：每天都亮，持续 1 天，窗口就等于亮灯日。两段空仓，跨过灯的亮灭。
const flat=[['2024-01-22','2024-03-20'],['2024-04-10','2024-06-12']],red={...quiet.find(r=>r.id==='red'),action:'flat',days:1};
const panel=fixture(dates,{signals:on(flat,'red')}),cfg=config(1,[red]),data=C.withRevisionInputs(panel,cfg,asset);

// --- 灯按信号日所在月份看；只在空仓且灯灭的日子做空 ---
const dark=d=>['2024-02','2024-04','2024-05'].includes(d.slice(0,7)),isFlat=d=>flat.some(([a,b])=>d>=a&&d<=b),result=C.run(data,cfg),points=result.details.points;
assert.deepEqual(data.season.map(s=>s?.on??null),dates.map(d=>d>='2024-06'?null:!dark(d)));
for(const d of dates.slice(0,-1)){
  const p=points[next(d)];
  assert.equal(p.signalDate,d);
  assert.equal(p.targetExposure,!isFlat(d)?3:dark(d)?-1:0,d);
  assert.equal(p.winningRule,!isFlat(d)?null:dark(d)?'season':'red',d);
  if(p.winningRule==='season'){
    assert.equal(p.flatRule,'red');assert.equal(p.state,'实心红点 · 财报季灯做空');
    assert.deepEqual(p.targetHoldings.map(([s,w])=>[s,Number(w.toFixed(9))]),[['SQQQ',.333333333]]);assert.ok(Math.abs(p.targetCash-2/3)<1e-9);
  }
}
// 换仓只发生在：空仓开始和结束、灯变的那个月的第一个信号日之后。
const moves=['2024-01-22','2024-02-01','2024-03-01','2024-03-21','2024-04-10','2024-06-03','2024-06-13'].map(next);
const traded=list=>list.filter(([,p])=>p.rebalanced).map(([d])=>d);
assert.deepEqual(traded(Object.entries(points)),moves);
assert.equal(result.audit.seasonShortDays,dates.slice(0,-1).filter(d=>isFlat(d)&&dark(d)).length);
assert.deepEqual(result.audit.revisionZero,{commitSHA:asset.commitSHA,htmlSHA256:asset.htmlSHA256,through:asset.through});
assert.ok(points[next('2024-02-01')].reasons.includes('财报季灯 2024-02 灭：最近四个财报月标普合计 +5%，本月不是财报月，顺着走，预测月收益 +0.1%，低于长期平均。当天按其他规则空仓，改为做空纳指 1×。'));
assert.ok(points[next('2024-03-01')].reasons.some(t=>t.startsWith('财报季灯 2024-03 亮：')&&t.endsWith('高于长期平均。空仓时不做空。')));
assert.ok(points[next('2024-04-01')].reasons.some(t=>t.startsWith('财报季灯 2024-04 灭：')&&t.includes('本月是财报月，涨多了容易落空')&&t.endsWith('当天有仓位，不改动。')));
assert.ok(!points[next('2024-06-03')].reasons.some(t=>t.startsWith('财报季灯')),'没有读数的月份不写');
// 倍数按底层敞口算；0 倍等于不做空。
assert.equal(C.run(data,config(.5,[red])).details.points[next('2024-02-01')].targetExposure,-.5);
assert.deepEqual(C.run(data,config(0,[red])).history,C.run(panel,{...cfg,rules:cfg.rules.map(r=>r.id==='season'?{...r,action:'ignore'}:r)}).history);

// --- 只减仓不清仓、闸门没有归零的日子不动；闸门归零就算空仓；波动率上限只管多头 ---
{
  const half={...red,action:'scale',value:.5};
  assert.ok(Object.values(C.run(data,config(1,[half])).details.points).every(p=>p.targetExposure>0));
  const days=weekdays('2021-07-01','2023-07-10'),dim={...asset,season:{rows:[...Array(25)].map((_,i)=>[`${2021+Math.floor((i+6)/12)}-${String((i+6)%12+1).padStart(2,'0')}`,0,.1,5,-.3])}};
  const falling={...fixture(days),returns:days.map(()=>[-.003,-.009,.003,.009,0])};
  for(const bearGateMethod of ['ensemble','ma200']){
    const gated=config(1,[],{start:days[1],end:days.at(-1),bearGateEnabled:true,bearGateMethod,cccStressBlueLimitEnabled:true});
    const p=C.run(C.withRevisionInputs({...falling,signals:days.map((_,i)=>i<20?0:1<<bits.indexOf('ccc_stress'))},gated,dim),gated).details.points,last=p[days.at(-1)];
    assert.equal(last.winningRule,'season');assert.equal(last.flatRule,null);assert.equal(last.state,'熊市闸门 · 财报季灯做空');
    assert.equal(last.targetExposure,-1);assert.equal(last.cccStressBlueLimit.applied,false);
    if(bearGateMethod==='ensemble')assert.ok(Object.values(p).some(x=>x.bearGate?.applied&&x.bearGate.multiplier>0&&x.targetExposure>0),'乘数没到 0 的日子仍是多头');
  }
}

// --- 账本与回测同日成交 ---
const publish=(source,settings)=>{const valid=C.validate({...settings,end:source.meta.end},source),list=C.targetSeries(source,valid,dates.length-1,true);return list.map((t,i)=>C.publishedTarget(source,i,t,'v'));};
function ledger(targets,band){
  const names=['TQQQ','SQQQ','BIL'],all=v=>Object.fromEntries(names.map(s=>[s,v]));
  const market=dates.map(date=>({date,closeAt:date+'T21:00:00Z',prices:all(100),costs:all(0),tradable:all(true)}));
  let state={startDate:dates[1],strategies:[{id:'a',lastDate:dates[1],amounts:{...targets[0].weights},points:[],band,pending:null,applied:targets[0]}]};
  for(let i=2;i<dates.length;i++){
    state=queueTargets(state,{a:targets[i-1]},dates[i-1]+'T22:00:00Z');
    state=advanceLedger(state,market.slice(0,i+1),{observedAt:dates[i]+'T22:00:00Z',sourceHash:'x'});
  }
  return traded(state.strategies[0].points.map(p=>[p.date,p]));
}
const targets=publish(data,cfg);
assert.deepEqual(ledger(targets,cfg.band),moves);
const steps=C.targetSeries(data,C.validate(cfg,data),dates.indexOf('2024-02-01'),true).at(-1).allocationBreakdown.steps;
assert.deepEqual(steps.map(s=>[s.label,s.kind,s.before,s.after]),[['实心红点','multiply',3,0],['财报季灯','target',0,-1]]);

// --- 16 套平均：只有空仓的几套换成做空；依据里先说为什么空仓，再说灯 ---
const page={window:{CustomBacktest:C}};page.globalThis=page;
for(const f of ['strategy-copy.js','position-explain.js','history-chart.js'])vm.runInNewContext(readFileSync(new URL('../public/'+f,import.meta.url),'utf8'),page);
const {StrategyCopy:S,PositionExplain:P,HistoryChart:H}=page.window,same=(a,b)=>assert.deepEqual(JSON.parse(JSON.stringify(a)),b);   // 页面脚本在另一个环境里跑，先转成普通数组再比
{
  const id=read('public/river-sets.json').id,river={...cfg,band:.1,ensemble:{id,scale:.85}},none=dates.map(()=>0);
  const source={...data,ensembleMembers:Array.from({length:16},(_,m)=>({signals:m<12?data.signals:none}))},r=C.run(source,river),at=d=>r.details.points[next(d)];
  assert.ok(Math.abs(at('2024-02-01').targetExposure-.85*(4*3-12)/16)<1e-9);assert.ok(Math.abs(at('2024-03-01').targetExposure-.85*12/16)<1e-9);
  assert.equal(r.audit.seasonShortDays,result.audit.seasonShortDays);
  assert.ok(at('2024-02-01').reasons.some(t=>t.startsWith('财报季灯 2024-02 灭：')&&t.endsWith('空仓的 12 套改为做空纳指 1×。')));
  assert.ok(at('2024-03-01').reasons.some(t=>t.startsWith('财报季灯 2024-03 亮：')&&t.endsWith('空仓的几套不做空。')));
  assert.ok(at('2024-04-01').reasons.some(t=>t.startsWith('财报季灯 2024-04 灭：')&&t.endsWith('没有空仓的套，不做空。')));
  const why=d=>{const c=S.causes(at(dates[dates.indexOf(d)-1]).ensemble,at(d).ensemble);return [c.list.map(x=>S.causeText(x)),c.rest];};
  same(why('2024-02-01'),[['财报季灯转灭（2024-02 灯灭）：新增 12 套由空仓改为做空（0× → −1×），平均 −0.75×；目前共 12 套'],'其余 4 套目标没变：4 套按常态持有 3×。']);
  same(why('2024-03-01')[0],['财报季灯转亮（2024-03 灯亮）：新增 12 套平掉空头，回到空仓（−1× → 0×），平均 +0.75×']);
  same(why('2024-04-10')[0],['实心红点触发（信号日 2024-04-10）：新增 12 套转为做空（财报季灯灭）（3× → −1×），平均 −3×；目前共 12 套']);
  assert.equal(why('2024-04-11')[1],'16 套目标没变：12 套按财报季灯做空 1×，4 套按常态持有 3×。');
  // 灯灭着的时候空仓期结束。
  const early={...data,signals:on([['2024-04-10','2024-05-08']],'red')},e=C.run({...early,ensembleMembers:Array.from({length:16},()=>({signals:early.signals}))},river).details.points;
  same(S.causes(e['2024-05-09'].ensemble,e['2024-05-10'].ensemble).list.map(x=>S.causeText(x)),['实心红点有效期结束（信号日 2024-05-08）：新增 16 套平掉空头，恢复常态仓位（−1× → 3×），平均 +4×']);
}
// 单套的说明：样本外面板和历史图。
{
  const shape=d=>({...points[d],date:d,weights:{...Object.fromEntries(points[d].holdings),BIL:points[d].cash}}),day=next('2024-02-01'),before='2024-02-01';
  const html=P.render(shape(day),shape(before),{config:cfg,isCustom:true,band:.05,lastTrade:{point:shape(before),date:before}});
  assert.match(html,/财报季灯灭：做空 1×/);assert.match(html,/<small>实心红点<\/small><b>0×<\/b>/);assert.match(html,/<small>财报季灯<\/small><b>-1×<\/b>/);assert.match(html,/SQQQ 33\.3%/);
  const lit=P.render(shape(next('2024-03-01')),shape('2024-03-01'),{config:cfg,isCustom:true,band:.05});
  assert.doesNotMatch(lit,/做空 1×/);assert.match(lit,/财报季灯 2024-03 亮/);
  assert.match(P.changeReason(shape(day),{point:shape(before),date:before},{isCustom:true,band:.05,previous:shape(before)}),/主导规则由「实心红点」变为「实心红点 · 财报季灯做空」/);
  same(H.customReasons(points[day],cfg),['实心红点：清仓至BIL（2024-02-01起，1日窗口）。','财报季灯灭（2024-02）：空仓改为做空纳指 1倍。']);
  const change=d=>H.customTransitions(points[dates[dates.indexOf(next(d))-1]],points[next(d)],cfg);
  same(change('2024-02-01'),['财报季灯 2024-02 转灭，空仓改为做空。']);
  same(change('2024-03-01'),['财报季灯 2024-03 转亮，平掉空头。']);
  same(change('2024-04-10'),['财报季灯 2024-04 是灭的，空仓换成做空。']);
  same(change('2024-06-03'),['财报季灯没有这个月的读数，平掉空头。']);
}
// 随策略变化的介绍文字：最后加的规则用这个版本的登记日期。
{
  const strategy=(ids,registeredAt)=>({name:'Exeter',registeredAt,startDate:registeredAt,configSnapshot:{...cfg,rules:quiet.map(r=>ids.includes(r.id)?{...r,action:'flat'}:r)}});
  const text=S.of(strategy(['gfsi_top','rev_accel','season'],'2027-01-05'));
  assert.ok(text.forward.includes('GFSI 顶底规则在 2026-12-25、加速灯在 2026-12-26、财报季灯在 2027-01-05 登记，此前的走势当时已经看得到，不算独立检验。'));
  assert.ok(text.signals.endsWith('盈利修正决定何时加仓、何时在空仓日做空、何时暂停熊市闸门。'));
  assert.ok(S.of(strategy(['gfsi_top','rev_accel'],'2026-12-26')).forward.includes('GFSI 顶底规则在 2026-12-25、加速灯在 2026-12-26 登记，'));
  assert.ok(S.of(strategy(['gfsi_top'],'2026-12-25')).forward.includes('GFSI 顶底规则在 2026-12-25 登记，'));
  assert.ok(S.of(strategy([],'2026-12-16')).signals.endsWith('盈利修正决定何时暂停熊市闸门。'));
}

// --- 设置、缺数据、旧版本 ---
assert.deepEqual(C.actionsFor('season'),['ignore','short']);
for(const action of ['flat','long','scale'])assert.throws(()=>C.validate({...cfg,rules:cfg.rules.map(r=>r.id==='season'?{...r,action}:r)},data),/财报季灯只在空仓日起作用/);
assert.equal(defaults.rules.find(r=>r.id==='season').action,'ignore','默认不响应');
assert.throws(()=>C.run(panel,cfg),/缺少财报季灯数据/);
assert.throws(()=>C.withRevisionInputs(panel,cfg,{...asset,season:undefined}),/缺少财报季灯数据/);
for(const bad of [['2024-07',1,1,1,1],['2024-13',1,1,1,1],['2024-06',2,1,1,1],['2024-06',true,1,1,1],['2024-06',1,null,1,1],['2024-06',1,1,1]])
  assert.throws(()=>C.withRevisionInputs(panel,cfg,{...asset,season:{rows:[...season.rows,bad]}}),/财报季灯读数无效/,JSON.stringify(bad));
const plain={...cfg,rules:cfg.rules.filter(r=>r.id!=='season')};
assert.equal(C.usesSeason(plain),false);assert.equal(C.withRevisionInputs(panel,plain,null),panel);
assert.deepEqual(C.run(panel,plain).details,C.run(panel,{...cfg,rules:cfg.rules.map(r=>r.id==='season'?{...r,action:'ignore'}:r)}).details,'没有这条规则的旧版本与不响应相同');
// 登记的策略：只缺财报季灯时只停它，零点和加速灯照常；整份缺失时三样都停。
{
  const full={...cfg,bearGateEnabled:true,revisionZeroGateReleaseEnabled:true,rules:cfg.rules.map(r=>r.id==='rev_accel'?{...r,action:'long'}:r)};
  const uses=s=>[C.usesRevisionZero(s),C.usesRevisionAccel(s),C.usesSeason(s)];
  assert.deepEqual(uses(registeredRevisionInputs(panel,full,asset).settings),[true,true,true]);
  assert.deepEqual(uses(registeredRevisionInputs(panel,full,{...asset,season:undefined}).settings),[true,true,false]);
  assert.deepEqual(uses(registeredRevisionInputs(panel,full,null).settings),[false,false,false]);
  assert.deepEqual(uses(full),[true,true,true],'不改动登记的配置');
}

// --- 上游页面：随周报一起读；旧页面没有这一块时沿用；已公布的月份不许变 ---
{
  const weekly=weekdays('2013-07-12','2013-08-30').filter(d=>new Date(d).getUTCDay()===5).map(d=>[d,1,1]);
  const html=rows=>'<script>\nconst D = '+JSON.stringify({weekly:weekly.map(([d,x,a])=>{const row=Array(20).fill(null);row[0]=d;row[7]=x;row[9]=a;row[19]=0;return row;}),...(rows?{season:{rows,now:1}}:{})})+';\n</script>';
  const fetchPage=rows=>async url=>url.includes('status.json')?{ok:true,json:async()=>({sha:'c'.repeat(40)})}:{ok:true,text:async()=>html(rows)};
  const first=parseRevisionZero(html(season.rows),'a'.repeat(40));
  assert.deepEqual(first.season,season);
  const more=[...season.rows,['2024-06',1,.8,3,.2]],updated=await refreshRevisionZero(fetchPage(more),first);
  assert.deepEqual(updated.season.rows,more);
  assert.deepEqual((await refreshRevisionZero(fetchPage(null),first)).season,season);
  await assert.rejects(refreshRevisionZero(fetchPage(season.rows.map((r,i)=>i===1?[r[0],1,...r.slice(2)]:r)),first),/财报季灯的历史读数发生变化：2024-02/);
  assert.throws(()=>parseRevisionZero(html([['2024-01',1,1,1]]),'a'.repeat(40)),/财报季灯读数无效/);
}

// --- 页面读数 ---
assert.deepEqual(revisionSummary(asset,dates.filter(d=>d<='2024-04-15')).season,{month:'2024-04',on:false,forecast:.2,sum:8,next:[{month:'2024-05',on:false,forecast:.3,sum:2}]});
assert.equal(revisionSummary(asset,dates).season,undefined,'没有当月读数时不显示');

// --- 真实数据：读数连续、覆盖回测，成绩落在检验时的范围内 ---
{
  const revision=validateRevisionZeroAsset(read('public/revision-zero.json')),rows=C.seasonRows(revision.season),real=read('public/custom-inputs.json'),live=read('public/daily-live.json');
  assert.ok(rows[0][0]<='2006-12'&&rows.at(-1)[0]>=real.meta.end.slice(0,7));
  const lit=rows.filter(([m])=>m>='2007-01'&&m<='2026-10');
  assert.ok(Math.abs(lit.filter(r=>r[1]).length/lit.length-.576)<.01,'2007 年以来亮灯的月份约 58%');
  const registered=read('tracking/registrations/custom-exeter-accel.json').configSnapshot;
  const settings=value=>({...registered,rules:[...registered.rules.filter(r=>!['rev_accel','season'].includes(r.id)),...(value?[{id:'season',action:'short',value,days:1,priority:1}]:[])]});
  const go=value=>{const c=settings(value);return C.run(C.extendInputs(real,null,read('public/dgs30.json'),live.vixTermRelease,c,read('public/gfsi-signals.json'),read('public/bb-oas.json'),revision,read('public/breadth-signals.json')),{...c,end:real.meta.end});};
  const base=go(0).metrics,half=go(.5),whole=go(1);
  assert.ok(half.metrics.sharpe>base.sharpe+.03&&whole.metrics.sharpe>half.metrics.sharpe,JSON.stringify([base.sharpe,half.metrics.sharpe,whole.metrics.sharpe]));
  assert.ok(whole.metrics.cagr>1.2&&whole.metrics.cagr<1.3&&whole.metrics.mdd>-.4,JSON.stringify(whole.metrics));
  assert.ok(whole.audit.seasonShortDays>940&&whole.audit.seasonShortDays<1060,'做空天数 '+whole.audit.seasonShortDays);
}
console.log('Season light: month lookup, short only when flat, bear gate and cap order, ledger, averaging, wording, upstream refresh and missing data verified.');
