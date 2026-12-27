// 受伤做空：和财报季灯看同一盏灯，只管不是红点清出来的空仓。看哪些日子做空、和财报季灯同时开时各用各的倍数、账本一致、说明文字、旧版本不受影响。
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {advanceLedger,queueTargets} from '../lib/forward-ledger.js';
import {registeredRevisionInputs} from '../lib/validation-history.js';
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
const defaults=C.defaults(),quiet=defaults.rules.map(r=>({...r,action:'ignore'})),flatOf=id=>({...quiet.find(r=>r.id===id),action:'flat',days:1});
// hurt、plain：受伤做空和财报季灯的倍数，null 为不响应。
const config=(hurt,plain,extra=[],over={})=>({...defaults,start:dates[1],end:dates.at(-1),baseExposure:3,band:.05,
  rules:quiet.map(r=>r.id==='season_hurt'&&hurt!==null?{...r,action:'short',value:hurt}:r.id==='season'&&plain!==null?{...r,action:'short',value:plain}:extra.find(x=>x.id===r.id)??r),...over});
const next=date=>dates[dates.indexOf(date)+1],inside=(list,d)=>list.some(([a,b])=>d>=a&&d<=b),mask=(...pairs)=>dates.map(d=>pairs.reduce((m,[list,id])=>inside(list,d)?m|1<<bits.indexOf(id):m,0));
// 两种清仓：红点（优先级 80）和信用压力（70）。红点在就算红点清的，不管同时还有没有别的规则。
const reds=[['2024-02-12','2024-03-20'],['2024-04-10','2024-04-25']],stress=[['2024-01-22','2024-03-08'],['2024-04-18','2024-06-12']];
const rules=[flatOf('red'),flatOf('ccc_stress')],panel=fixture(dates,{signals:mask([reds,'red'],[stress,'ccc_stress'])}),cfg=config(.75,null,rules),data=C.withRevisionInputs(panel,cfg,asset);
const dark=d=>['2024-02','2024-04','2024-05'].includes(d.slice(0,7)),isRed=d=>inside(reds,d),isFlat=d=>isRed(d)||inside(stress,d);

// --- 灯灭、空仓、又不是红点清的，才做空 ---
const result=C.run(data,cfg),points=result.details.points;
for(const d of dates.slice(0,-1)){
  const p=points[next(d)],short=isFlat(d)&&dark(d)&&!isRed(d);
  assert.equal(p.targetExposure,!isFlat(d)?3:short?-.75:0,d);
  assert.equal(p.winningRule,!isFlat(d)?null:short?'season_hurt':isRed(d)?'red':'ccc_stress',d);
  if(short){assert.equal(p.flatRule,'ccc_stress');assert.equal(p.state,'信用压力（分位≥95） · 受伤做空');assert.deepEqual(p.targetHoldings.map(([s,w])=>[s,Number(w.toFixed(9))]),[['SQQQ',.25]]);}
  else assert.equal(p.flatRule,undefined,d);
}
const count=test=>dates.slice(0,-1).filter(test).length,hurtDays=count(d=>isFlat(d)&&dark(d)&&!isRed(d));
assert.ok(hurtDays>30&&count(d=>isRed(d)&&dark(d))>20);assert.equal(result.audit.seasonShortDays,hurtDays);
assert.deepEqual(result.audit.revisionZero,{commitSHA:asset.commitSHA,htmlSHA256:asset.htmlSHA256,through:asset.through});
// 换仓：清仓、灯灭、红点接手、红点结束、灯亮……各在信号日之后一天。
const moves=['2024-01-22','2024-02-01','2024-02-12','2024-03-21','2024-04-10','2024-04-26','2024-06-03','2024-06-13'].map(next);
const traded=list=>list.filter(([,p])=>p.rebalanced).map(([d])=>d);
assert.deepEqual(traded(Object.entries(points)),moves);
const says=(d,text,from=points)=>assert.ok(from[next(d)].reasons.some(t=>t.startsWith('财报季灯 '+d.slice(0,7))&&t.endsWith(text)),d+' '+from[next(d)].reasons.join('|'));
says('2024-02-01','低于长期平均。当天按其他规则空仓，而且不是红点清的（市场受伤），改为做空纳指 0.75×。');
says('2024-02-12','低于长期平均。当天的空仓是红点清出来的（高位过热，市场没有受伤），不做空。');
says('2024-03-01','高于长期平均。空仓时不做空。');says('2024-04-01','低于长期平均。当天有仓位，不改动。');
// 倍数 0 等于不做空。
assert.deepEqual(C.run(data,config(0,null,rules)).history,C.run(panel,config(null,null,rules)).history);

// --- 和财报季灯同时开：受伤的日子用自己的倍数，红点清的仓归财报季灯 ---
{
  const both=config(.75,.5,rules),r=C.run(data,both),p=r.details.points;
  for(const d of dates.slice(0,-1)){
    const x=p[next(d)],short=isFlat(d)&&dark(d);
    assert.equal(x.targetExposure,!isFlat(d)?3:!short?0:isRed(d)?-.5:-.75,d);
    if(short)assert.deepEqual([x.winningRule,x.flatRule],isRed(d)?['season','red']:['season_hurt','ccc_stress'],d);
  }
  assert.equal(r.audit.seasonShortDays,count(d=>isFlat(d)&&dark(d)));
  // 财报季灯单独开时的结果不受新规则影响。
  const alone=config(null,.5,rules);
  assert.ok(Object.values(C.run(data,alone).details.points).every(x=>x.winningRule!=='season_hurt'));
  assert.deepEqual(C.run(data,{...alone,rules:alone.rules.filter(x=>x.id!=='season_hurt')}).details,C.run(data,alone).details,'没有这条规则的旧版本与不响应相同');
}

// --- 黄点锁仓、GFSI 顶、熊市闸门全关，都算受伤；空心红点和实心红点一样不算 ---
{
  const lock={...quiet.find(r=>r.id==='yellow'),action:'flat',unlock:{tdcEnabled:true,tdcThreshold:60,priceEnabled:true,repairPct:3,blueEnabled:false}},day='2024-02-05';
  const locked=fixture(dates,{signals:mask([[[day,day]],'yellow']),yellowContext:{tdc:dates.map(()=>90),qqqDrawdown52:dates.map(()=>-.15)}});
  const at=(source,rule)=>{const c=config(1,null,[rule]);return C.run(C.withRevisionInputs(source,c,asset),c).details.points[next(day)];};
  assert.deepEqual([at(locked,lock).winningRule,at(locked,lock).flatRule,at(locked,lock).targetExposure],['season_hurt','yellow',-1]);
  const top={...panel,signals:dates.map(()=>0),gfsiSignals:{sourceRevision:'c'.repeat(40),through:dates.at(-1),events:{},restarts:{},tops:{[day]:true}}};
  assert.deepEqual([at(top,flatOf('gfsi_top')).winningRule,at(top,flatOf('gfsi_top')).flatRule],['season_hurt','gfsi_top']);
  const hollow=at(fixture(dates,{signals:mask([[[day,day]],'red_ad'])}),flatOf('red_ad'));
  assert.deepEqual([hollow.winningRule,hollow.targetExposure],['red_ad',0]);
  const days=weekdays('2021-07-01','2023-07-10'),dim={...asset,season:{rows:[...Array(25)].map((_,i)=>[`${2021+Math.floor((i+6)/12)}-${String((i+6)%12+1).padStart(2,'0')}`,0,.1,5,-.3])}};
  const falling={...fixture(days),returns:days.map(()=>[-.003,-.009,.003,.009,0])},gated=config(1,null,[],{start:days[1],end:days.at(-1),bearGateEnabled:true,bearGateMethod:'ensemble'});
  const last=C.run(C.withRevisionInputs(falling,gated,dim),gated).details.points[days.at(-1)];
  assert.deepEqual([last.winningRule,last.flatRule,last.state,last.targetExposure],['season_hurt',null,'熊市闸门 · 受伤做空',-1]);
}

// --- 账本与回测同日成交 ---
{
  const valid=C.validate({...cfg,end:data.meta.end},data),targets=C.targetSeries(data,valid,dates.length-1,true).map((t,i)=>C.publishedTarget(data,i,t,'v'));
  const names=['TQQQ','SQQQ','BIL'],all=v=>Object.fromEntries(names.map(s=>[s,v])),market=dates.map(date=>({date,closeAt:date+'T21:00:00Z',prices:all(100),costs:all(0),tradable:all(true)}));
  let state={startDate:dates[1],strategies:[{id:'a',lastDate:dates[1],amounts:{...targets[0].weights},points:[],band:cfg.band,pending:null,applied:targets[0]}]};
  for(let i=2;i<dates.length;i++){
    state=queueTargets(state,{a:targets[i-1]},dates[i-1]+'T22:00:00Z');
    state=advanceLedger(state,market.slice(0,i+1),{observedAt:dates[i]+'T22:00:00Z',sourceHash:'x'});
  }
  assert.deepEqual(traded(state.strategies[0].points.map(p=>[p.date,p])),moves);
  const steps=C.targetSeries(data,valid,dates.indexOf('2024-02-01'),true).at(-1).allocationBreakdown.steps;
  assert.deepEqual(steps.map(s=>[s.label,s.kind,s.before,s.after]),[['信用压力（分位≥95）','multiply',3,0],['受伤做空','target',0,-.75]]);
}

// --- 16 套平均 ---
const page={window:{CustomBacktest:C}};page.globalThis=page;
for(const f of ['strategy-copy.js','position-explain.js','history-chart.js','strategy-details.js'])vm.runInNewContext(readFileSync(new URL('../public/'+f,import.meta.url),'utf8'),page);
const {StrategyCopy:S,PositionExplain:P,HistoryChart:H,StrategyDetails:Details}=page.window,same=(a,b)=>assert.deepEqual(JSON.parse(JSON.stringify(a)),b);
{
  const id=read('public/river-sets.json').id,none=dates.map(()=>0),only=mask([stress,'ccc_stress']);
  // 前 6 套红点和信用压力都有，中间 4 套只有信用压力，后 6 套什么都没有。
  const source={...data,ensembleMembers:Array.from({length:16},(_,m)=>({signals:m<6?data.signals:m<10?only:none}))},run=c=>C.run(source,{...c,band:.1,ensemble:{id,scale:.85}}),r=run(cfg),at=d=>r.details.points[next(d)];
  assert.ok(Math.abs(at('2024-02-12').targetExposure-.85*(6*3-4*.75)/16)<1e-9);
  says('2024-02-01','不是红点清仓的 10 套改为做空纳指 0.75×。',r.details.points);
  says('2024-02-12','不是红点清仓的 4 套改为做空纳指 0.75×，红点清仓的 6 套不做空。',r.details.points);
  says('2024-04-10','低于长期平均。红点清仓的 6 套不做空。',r.details.points);
  says('2024-04-01','低于长期平均。没有要做空的套。',r.details.points);
  says('2024-02-12','不是红点清仓的 4 套改为做空纳指 0.75×，红点清仓的 6 套改为做空纳指 0.5×。',run(config(.75,.5,rules)).details.points);
  const why=(d,from=r)=>{const q=x=>from.details.points[x].ensemble,c=S.causes(q(dates[dates.indexOf(d)]),q(next(d)));return [c.list.map(x=>S.causeText(x)),c.rest];};
  same(why('2024-02-01'),[['财报季灯转灭（2024-02 灯灭）：新增 10 套由空仓改为做空（0× → −0.75×），平均 −0.47×；目前共 10 套'],'其余 6 套目标没变：6 套按常态持有 3×。']);
  // 灯一直灭着，红点接手和红点结束：说红点，不说灯。
  same(why('2024-02-12'),[['实心红点触发（信号日 2024-02-12）：新增 6 套平掉空头，转为空仓（−0.75× → 0×），平均 +0.28×；目前共 6 套'],'其余 10 套目标没变：6 套按常态持有 3×，4 套按受伤做空规则做空 0.75×。']);
  same(why('2024-04-26')[0],['实心红点有效期结束（信号日 2024-04-25）：新增 6 套转为做空（财报季灯灭）（0× → −0.75×），平均 −0.28×']);
  same(why('2024-04-26',run(config(.75,.5,rules)))[0],['实心红点有效期结束（信号日 2024-04-25）：新增 6 套加大做空倍数（−0.5× → −0.75×），平均 −0.09×']);
}
// 单套的说明：样本外面板和历史图。
{
  const shape=d=>({...points[d],date:d,weights:{...Object.fromEntries(points[d].holdings),BIL:points[d].cash}}),day=next('2024-02-01'),before='2024-02-01';
  const html=P.render(shape(day),shape(before),{config:cfg,isCustom:true,band:.05,lastTrade:{point:shape(before),date:before}});
  assert.match(html,/受伤做空：0\.75×/);assert.match(html,/<small>受伤做空<\/small><b>-0\.75×<\/b>/);assert.match(html,/SQQQ 25\.0%/);assert.doesNotMatch(html,/财报季灯灭：做空/);
  assert.match(P.render(shape(next('2024-02-12')),shape('2024-02-12'),{config:cfg,isCustom:true,band:.05}),/当天的空仓是红点清出来的/);
  same(H.customReasons(points[day],cfg).slice(-1),['受伤做空（财报季灯 2024-02 灭，不是红点清的仓）：空仓改为做空纳指 0.75倍。']);
  const change=(d,from=points)=>H.customTransitions(from[dates[dates.indexOf(next(d))-1]],from[next(d)],cfg);
  same(change('2024-02-01'),['财报季灯 2024-02 转灭，空仓改为做空。']);
  same(change('2024-02-12'),['改由红点清仓，平掉空头。']);
  same(change('2024-04-26'),['实心红点的有效期结束。','空仓不再是红点清出来的，财报季灯 2024-04 又是灭的，改为做空。']);
  same(change('2024-04-26',C.run(data,config(.75,.5,rules)).details.points),['实心红点的有效期结束。','空仓的原因变了，做空由 0.50× 改为 0.75×。']);
  same(change('2024-06-13'),['信用压力（分位≥95）条件退出。']);
}
// 策略规则弹窗：登记规则那一行，和算出仓位的步骤。
{
  const valid=C.validate({...config(.75,.5,rules),end:data.meta.end},data),t=C.targetSeries(data,valid,dates.indexOf('2024-02-01'),true).at(-1);
  const html=Details.registeredContent({name:'Exeter',holdings:[{symbol:'SQQQ',weight:.25,leverage:-3}],cash:.75,exposure:-.75,signalDate:'2024-02-01',formula:'',reasons:[],allocationBreakdown:t.allocationBreakdown,configSnapshot:valid});
  assert.match(html,/<strong>财报季灯<\/strong> · 指定纳指空头 0\.5 · 灯灭且按其他规则空仓时<\/li>/);assert.match(html,/<strong>受伤做空<\/strong> · 指定纳指空头 0\.75 · 灯灭且按其他规则空仓时（红点清仓除外）<\/li>/);
  assert.match(html,/<dt>受伤做空<\/dt><dd><strong>设为 -0\.75 倍<\/strong>/);
}
// 随策略变化的介绍文字。
{
  const strategy=(ids,registeredAt)=>({name:'Exeter',registeredAt,startDate:registeredAt,configSnapshot:{...cfg,rules:quiet.map(r=>ids.includes(r.id)?{...r,action:'flat'}:r)}});
  const text=S.of(strategy(['gfsi_top','rev_accel','season_hurt'],'2027-01-05'));
  assert.ok(text.forward.includes('GFSI 顶底规则在 2026-12-25、加速灯在 2026-12-26、受伤做空在 2027-01-05 登记，'));
  assert.ok(text.signals.endsWith('盈利修正决定何时加仓、何时在空仓日做空、何时暂停熊市闸门。'));
  assert.ok(S.of(strategy(['gfsi_top','rev_accel','season','season_hurt'],'2027-01-05')).forward.includes('财报季灯在 2026-12-26、受伤做空在 2027-01-05 登记，'));
}

// --- 设置和缺数据 ---
assert.deepEqual(C.actionsFor('season_hurt'),['ignore','short']);assert.equal(defaults.rules.find(r=>r.id==='season_hurt').action,'ignore','默认不响应');
for(const action of ['flat','long','scale'])assert.throws(()=>C.validate({...cfg,rules:cfg.rules.map(r=>r.id==='season_hurt'?{...r,action}:r)},data),/受伤做空只在空仓日起作用/);
assert.equal(C.usesSeason(cfg),true);assert.throws(()=>C.run(panel,cfg),/缺少财报季灯数据/);
assert.equal(C.usesSeason(registeredRevisionInputs(panel,cfg,{...asset,season:undefined}).settings),false,'缺灯的读数时停用');
assert.equal(C.usesSeason(registeredRevisionInputs(panel,cfg,asset).settings),true);

// --- 真实数据：和财报季灯正面比，两个登记策略的配置都是 ---
{
  const real=read('public/custom-inputs.json'),live=read('public/daily-live.json'),shared=[read('public/dgs30.json'),live.vixTermRelease],rest=[read('public/gfsi-signals.json'),read('public/bb-oas.json'),read('public/revision-zero.json'),read('public/breadth-signals.json'),read('public/river-signals.json')];
  const go=(id,extra)=>{const c=structuredClone(read(`tracking/registrations/${id}.json`).configSnapshot);c.rules=[...c.rules.filter(r=>!['season','season_hurt'].includes(r.id)),...extra];return C.run(C.extendInputs(real,null,...shared,c,...rest),{...c,end:real.meta.end});};
  const plain={id:'season',action:'short',value:.5,days:1,priority:1},hurt=value=>({id:'season_hurt',action:'short',value,days:1,priority:2});
  for(const [id,value] of [['custom-exeter-season',.75],['custom-exeter-river-season',1]]){
    const old=go(id,[plain]),now=go(id,[hurt(value)]);
    assert.ok(now.metrics.sharpe>old.metrics.sharpe+.02&&now.metrics.cagr>old.metrics.cagr&&now.metrics.mdd>=old.metrics.mdd-1e-9,JSON.stringify([id,old.metrics,now.metrics]));
    assert.ok(now.audit.seasonShortDays<old.audit.seasonShortDays*.65,'做空的日子少了三分之一以上');
  }
}
console.log('Hurt short: red-dot flats excluded, precedence over the season light, lock, top and gate count as hurt, ledger, averaging, wording and missing data verified.');
