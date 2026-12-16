import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {parseBbOas,refreshBbOas} from './bb-oas.mjs';
import {registeredBbInputs} from '../lib/validation-history.js';
import '../public/custom-backtest.js';

const C=globalThis.CustomBacktest;
const read=file=>JSON.parse(readFileSync(new URL('../'+file,import.meta.url)));
const above='cccAboveBbConfirmEnabled',release='cccStressBbReleaseEnabled';
const dates=Array.from({length:235},(_,i)=>new Date(Date.UTC(2010,0,1+i)).toISOString().slice(0,10));
const end=dates.at(-1),start=dates[1];
const panel={schemaVersion:1,meta:{start,end,inputHash:'fixture'},dates,
  symbols:[{symbol:'QQQ',underlying:'QQQ',leverage:1},{symbol:'TQQQ',underlying:'QQQ',leverage:3},{symbol:'BIL',leverage:0}],
  signalTypes:C.RULES.slice(0,9).map(r=>r.id),signals:dates.map(()=>0),tradable:dates.map(()=>7),
  returns:dates.map((_,i)=>[i%2?.025:-.025,0,0]),costs:dates.map(()=>[0,0,0]),
  readings:dates.map((_,i)=>[null,null,null,null,null,dates[i-1]??null]),
  yellowContext:{tdc:dates.map(()=>null),qqqDrawdown52:dates.map(()=>null)}};
const defaults=C.defaults();
const config={...defaults,start,end,baseExposure:3,rules:defaults.rules.map(r=>({...r,action:'ignore'}))};
const asset={series:'BAMLH0A1HYBB',through:end,observations:Object.fromEntries(dates.map(d=>[d,2.1]))};
const source=(cfg,raw=asset,input=panel)=>C.extendInputs(input,null,null,input.vixTermRelease,cfg,null,raw);
const execute=(cfg,raw,input)=>C.run(source(cfg,raw,input),cfg);
const point=(result,signalRow)=>result.details.points[dates[signalRow+1]];
const setRule=(c,id,fields)=>Object.assign(c.rules.find(r=>r.id===id),fields);
for(const key of [above,release]){
  assert.equal(defaults[key],false);
  const legacy=structuredClone(config);delete legacy[key];
  assert.equal(C.validate(legacy,panel)[key],false);
  for(const v of [0,1,'false',null])assert.throws(()=>C.validate({...legacy,[key]:v},panel),/开关无效/);
  const enabled={...config,[key]:true};
  const observation=dates.at(-2);
  const lagged={...asset,through:observation};
  assert.equal(execute(enabled,lagged).range.end,end,'BB only needs to cover the lagged CCC source date');
  assert.throws(()=>source(enabled,null),new RegExp(observation));
  assert.throws(()=>source(enabled,{...asset,through:dates.at(-3)}),new RegExp(observation));
  assert.throws(()=>C.run(panel,enabled),new RegExp(observation));
}
assert.deepEqual(execute(config,null).details,C.run(panel,config).details);
assert(!('bb' in point(execute(config,null),202)));

const confirmation={...structuredClone(config),[above]:true};
setRule(confirmation,'ccc_above',{action:'scale',value:.5});
setRule(confirmation,'ccc_top',{action:'scale',value:.5,days:3,stackWithCredit:true});
const both=structuredClone(panel);
both.signals.fill(1<<8,200,208);
both.signals[202]|=1<<5;
const crossing=structuredClone(asset);
Object.assign(crossing.observations,{[dates[200]]:3,[dates[201]]:3,[dates[202]]:1});
const checked=execute(confirmation,crossing,both);
assert.equal(point(checked,200).targetExposure,3,'Equality at a constant decimal spread is unconfirmed');
assert.equal(point(checked,201).targetExposure,1.5);
assert.equal(point(checked,202).creditStack.selected,true);
assert.equal(point(checked,202).targetExposure,.75);
assert.equal(point(checked,203).creditStack,null);
assert.equal(point(checked,203).targetExposure,1.5,'Only the top warning remains');
assert.equal(point(checked,203).bb.aboveSkipped,true);
assert.equal(point(checked,203).bb.date,dates[202]);
const display=C.readings(source(confirmation,crossing,both),confirmation)[dates[203]];
assert.equal(display.creditAboveRaw,true);assert.equal(display.creditAbove,false);
const noLookahead=structuredClone(crossing);
for(const d of dates.slice(202))noLookahead.observations[d]=9;
const changed=execute(confirmation,noLookahead,both);
for(let i=0;i<=202;i++)assert.deepEqual(point(changed,i),point(checked,i));
assert.notDeepEqual(point(changed,203),point(checked,203),'The following signal sees the changed observation');

const warningConfig=structuredClone(confirmation);
setRule(warningConfig,'blue',{action:'blue_ladder',value:3,steps:1,exitOnWarning:true});
const warnings=structuredClone(panel);
warnings.signals.fill(1<<8,200,205);
warnings.signals[200]|=1<<2;
const exits=execute(warningConfig,crossing,warnings);
assert.equal(point(exits,200).winningRule,'blue','Unconfirmed bit 8 cannot exit the blue holding');
assert.deepEqual(point(exits,201).warningExit.rules,['blue'],'Confirmation creates a new warning while raw bit 8 stays set');

const pressure=structuredClone(panel);
pressure.signals.fill(1<<7,208,215);
const choppy=structuredClone(pressure);
// Volatile but rising QQQ: the close stays above its 10-day average and the cap still binds.
for(let i=190;i<dates.length;i++)pressure.returns[i]=[i%2?.03:-.01,0,0];
const cap={...structuredClone(config),cccStressBlueLimitEnabled:true,[release]:true};
setRule(cap,'ccc_stress',{action:'scale',value:.8});
const falling=structuredClone(asset);
for(let i=196;i<=210;i++)falling.observations[dates[i]]=2-(i-196)*.05;
const released=execute(cap,falling,pressure);
const fallingDay=point(released,210),flatDay=point(execute(cap,asset,pressure),210);
assert.equal(fallingDay.winningRule,'ccc_stress');
assert.equal(fallingDay.bb.falling,true);assert.equal(fallingDay.bb.capReleased,true);
assert.equal(fallingDay.cccStressBlueLimit.qqqAboveMa10,true);
const falling10=point(execute(cap,falling,choppy),210);
assert.equal(falling10.bb.falling,true);assert.equal(falling10.cccStressBlueLimit.qqqAboveMa10,false);
assert.equal(falling10.bb.capReleased,false,'A BB rollover with QQQ below its 10-day average keeps the cap');
assert.equal(falling10.cccStressBlueLimit.applied,true);
assert.equal(fallingDay.targetExposure,fallingDay.cccStressBlueLimit.originalExposure);
assert.ok(Math.abs(fallingDay.targetExposure-2.4)<1e-12,'Stress multiplier still applies');
assert.equal(flatDay.bb.falling,false);assert.equal(flatDay.cccStressBlueLimit.applied,true);
assert.equal(flatDay.targetExposure,flatDay.cccStressBlueLimit.cap);
const noCap=point(execute({...cap,cccStressBlueLimitEnabled:false},falling,pressure),210);
assert.equal(noCap.targetExposure,fallingDay.targetExposure);
assert.equal(noCap.cccStressBlueLimit,null);assert.equal(noCap.bb.capReleased,false);
const rising=structuredClone(asset);
for(let i=200;i<=208;i++)rising.observations[dates[i]]=3;
rising.observations[dates[209]]=2;
const noSlope=point(execute(cap,rising,pressure),210);
assert.ok(noSlope.bb.value<noSlope.bb.ma10);assert.equal(noSlope.bb.falling,false);
// MA10 rises on the last two rows but is still below its level three rows ago.
const rebound=structuredClone(asset);
Object.assign(rebound.observations,{[dates[197]]:8,[dates[198]]:.5,[dates[199]]:.5,
  [dates[207]]:1,[dates[208]]:1,[dates[209]]:1});
const slope=source(cap,rebound).bbReadings;
assert.ok(slope[210].ma10>slope[209].ma10&&slope[210].ma10>slope[208].ma10&&slope[210].ma10<slope[207].ma10);
assert.equal(slope[210].falling,true);

const opening=structuredClone(pressure),bottom=structuredClone(cap);
opening.vixTermRelease={through:end,events:{[dates[208]]:{blue_date:dates[207],wait:1,s41:1}}};
setRule(bottom,'triangle',{action:'scale',value:4,days:4,exitOnWarning:true,priority:99});
assert.deepEqual(point(execute(bottom,falling,opening),208).warningExit.rules,['triangle']);
assert.equal(point(execute(bottom,asset,opening),208).winningRule,'triangle','An actually capped opening has not reached the exit threshold');

const gaps=structuredClone(asset);
for(let i=0;i<4;i++)delete gaps.observations[dates[i]];
for(let i=200;i<211;i++)delete gaps.observations[dates[i]];
const gapConfig={...cap,[above]:true};
setRule(gapConfig,'ccc_above',{action:'scale',value:.5});
const gapPanel=structuredClone(pressure);gapPanel.signals[209]|=1<<8;
const incomplete=source(gapConfig,gaps,gapPanel).bbReadings;
assert.equal(incomplete[4].value,null);
assert.equal(incomplete[5].value,2.1);assert.equal(incomplete[5].ma10,null);
assert.equal(incomplete[206].value,2.1);
assert.equal(incomplete[207].date,dates[199],'Seven calendar days is still usable');
assert.equal(incomplete[208].value,null,'Eight calendar days is stale');
assert.equal(incomplete[212].ma200,null);assert.equal(incomplete[212].ma10,null);
assert.equal(incomplete[221].ma10,2.1);assert.equal(incomplete[221].falling,false);
assert.equal(incomplete[212].confirmed,true);
const gapDay=point(execute(gapConfig,gaps,gapPanel),209);
assert.ok(gapDay.activeRules.includes('ccc_above'));assert.equal(gapDay.cccStressBlueLimit.applied,true);
const oldRows=[{date:end}],oldPanel={...panel,readings:panel.readings.slice(0,-1)};
const observed={inputHash:'fixture',rows:[{date:end,readings:panel.readings.at(-1)}]};
const deferred={deferOnMissingCoverage:true};
const repaired=registeredBbInputs(oldPanel,confirmation,oldRows,observed,{...asset,through:dates.at(-2)},deferred);
assert.deepEqual(repaired.bbReadings.at(-1),source(confirmation).bbReadings.at(-1));
assert.equal(registeredBbInputs(oldPanel,confirmation,oldRows,observed,{...asset,through:dates.at(-3)},deferred),null);
assert.throws(()=>registeredBbInputs(oldPanel,confirmation,oldRows,observed,null),/BB 利差数据未覆盖 CCC 源观测日/);

const sha='a'.repeat(40),csv='date,bb_oas_pct\r\n2005-10-24,2.57\r\n';
const pinned=parseBbOas(csv,sha),credit={verified:true,source:{commitSHA:sha}};
assert.equal(pinned.csvSHA256,createHash('sha256').update(csv).digest('hex'));
const fetchCsv=async url=>{assert.ok(url.endsWith('/'+sha+'/data/bb_oas.csv'));return {ok:true,text:async()=>csv};};
assert.deepEqual(await refreshBbOas(fetchCsv,credit,null),pinned);
await assert.rejects(refreshBbOas(fetchCsv,{...credit,verified:false},pinned),/已核验提交/);
await assert.rejects(refreshBbOas(async()=>({ok:false,status:404}),credit,null),/404/);

const historyPanel=read('public/custom-inputs.json'),live=read('public/daily-live.json'),bb=read('public/bb-oas.json');
const rates=read('public/dgs30.json'),vix=read('public/vix-term-release.json'),gfsi=read('scripts/fixtures/gfsi-signals-2c7fac0.json');
// The pins below were computed with GFSI 2c7fac0's signals; public/gfsi-signals.json follows GFSI main every day.
const cutoff='2026-12-04',bbThrough='2026-12-03';
assert.ok(live.customHistory.signalThrough>=cutoff);
const extension={...live.customHistory,rows:live.customHistory.rows.filter(r=>r.date<=cutoff),signalThrough:cutoff};
assert.equal(extension.rows.at(-1).readings[5],bbThrough);
const laggedBb={...bb,through:bbThrough,observations:Object.fromEntries(Object.entries(bb.observations).filter(([date])=>date<=bbThrough))};
// Keep the historical acceptance window fixed as daily files advance.
const vixInput=C.hasTriangleCoverage(live.vixTermRelease,vix.through)?live.vixTermRelease:vix;
const exeter=read('tracking/registrations/custom-exeter-bb.json').configSnapshot;
const chao=read('tracking/registrations/custom-chao-1-combined.json').configSnapshot;
// Pins depend on the frozen signal panel and the archived Exeter settings.
const legacyPanel=historyPanel.meta.inputHash==='1501c042f02945b78242683f89d0a71e0eff2b36ab27a39dc5ebbe37e51b0833';
const december13=historyPanel.meta.inputHash==='19594e1792d71fb44a3e95499a9e66dc1ecd29fc94ee5d5409b5faa5533909d8';
const cases=legacyPanel?[
  [exeter,[[78.9,-36.4,1.45],[87.5,-37.5,1.51],[81.9,-38.3,1.47],[90.7,-38.3,1.53]],'1399477bf5866f3b56b20f10dc3f5c47e13bc43d31eca2e8564eec8d4ca07eee'],
  [chao,[[67.7,-47.5,1.38],[78.2,-47.5,1.45],[69.6,-47.5,1.41],[80.2,-47.5,1.47]],'efc0e96c1b5e1a3bf0d8a0092068334e1d530176363809ddf3ae7a31da4345b3']
]:december13?[
  [exeter,[[73.2,-35.4,1.41],[80.0,-37.5,1.45],[76.1,-38.3,1.44],[83.1,-38.3,1.48]],'805768c5e8402f934ae221eb2baf906c989a5123d01fed19e1a55339169ba1db'],
  [chao,[[64.5,-47.5,1.36],[73.6,-47.5,1.40],[66.3,-47.5,1.38],[75.5,-47.5,1.42]],'e5f830712cf16f2b6f80f12474cfc093fd5920927274aa5d280b8f7a592beda2']
]:[
  [exeter,[[73.2,-35.4,1.41],[80.1,-37.5,1.45],[76.2,-38.3,1.44],[83.2,-38.3,1.48]],'82bb8fefd923e1c6a0b759d6bf767925ce2f2c325492c1ac3336c6ed6a89fc3b'],
  [chao,[[64.3,-47.5,1.35],[73.4,-47.5,1.40],[66.2,-47.5,1.38],[75.3,-47.5,1.42]],'25ba9f643cc30535def71a396707dee0e18b5807c2ade27b8cf1ba076f023aee']
];
for(const [registered,expected,legacyHash] of cases){
  for(const [index,[cagr,mdd,sharpe]] of expected.entries()){
    const cfg={...registered,start:'2007-01-03',end:cutoff,[above]:!!(index&1),[release]:!!(index&2)};
    const data=C.extendInputs(historyPanel,extension,rates,vixInput,cfg,gfsi,C.usesBb(cfg)?laggedBb:null);
    const result=C.run(data,cfg),m=result.metrics;
    assert.deepEqual(result.range,{start:cfg.start,end:cutoff});
    assert.ok(Math.abs(m.cagr*100-cagr)<=1&&Math.abs(m.mdd*100-mdd)<=1);
    assert.equal(Number(m.sharpe.toFixed(2)),sharpe);
    if(index===0){
      // Compare the complete pre-switch run for each panel version.
      const hash=createHash('sha256');
      for(const [date,p] of Object.entries(result.details.points)){
        hash.update(JSON.stringify([date,p.signalDate,p.nav,p.targetExposure,p.targetHoldings,p.targetCash,p.exposure,p.holdings,p.cash,p.rebalanced,p.state])+'\n');
      }
      assert.equal(hash.digest('hex'),legacyHash,registered.name+' daily pre-switch holdings, targets, NAV and rebalances');
    }
    console.log(`BB ${cfg.name} confirm=${cfg[above]} release=${cfg[release]} CAGR=${(m.cagr*100).toFixed(3)}% MDD=${(m.mdd*100).toFixed(3)}% Sharpe=${m.sharpe.toFixed(4)}`);
  }
}
