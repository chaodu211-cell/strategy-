import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {REVISION_ZERO_START,parseRevisionZero,previousReportFriday,refreshRevisionZero,validateRevisionZeroAsset} from './revision-zero.mjs';
import '../public/custom-backtest.js';

const C=globalThis.CustomBacktest;
const read=file=>JSON.parse(readFileSync(new URL('../'+file,import.meta.url)));
const asset=validateRevisionZeroAsset(read('public/revision-zero.json'));
const eventDates=C.revisionZeroEvents(asset.weekly);
// 2026-12-26 重录：上游改用周报图里的 EPS，2016-12 起的增速基数由此订正，零点从 18 个变为 14 个。
const expected=`2015-03-20 2016-01-08 2016-04-01 2016-04-15
2017-05-05 2017-11-10 2019-03-22 2020-01-03 2020-06-26
2023-01-06 2023-04-21 2024-02-09 2025-01-03 2025-06-27`.split(/\s+/);
assert.deepEqual(eventDates.filter(date=>date<='2025-06-27'),expected);

const weekly=[
  ['2011-07-01',-1,-1,0],
  ['2011-07-08',-1,null,1],
  ['2011-07-15',-1,0,0],
  ['2011-07-22',-1,1,1],
  ['2011-07-29',-1,-1,0],
  ['2011-08-05',null,1,0],
  ['2011-08-12',-1,1,0],
  ['2011-08-19',-1,-1,1],
  ['2011-08-26',0,1,0],
  ['2011-09-02',-1,-1,0],
  ['2011-09-09',-1,1,0],
];
const html=rows=>'<script>\nconst D = '+JSON.stringify({weekly:rows.map(([date,x13,a8,spliced])=>{
  const row=Array(20).fill(null);
  row[0]=date;row[7]=x13;row[9]=a8;row[19]=spliced;
  return row;
})})+';\n</script>';
// The page starts at REVISION_ZERO_START; parse/refresh checks use the same rows moved there.
const shift=rows=>rows.map(([date,...rest])=>{
  const day=new Date(date+'T00:00:00Z');
  day.setUTCDate(day.getUTCDate()+Date.UTC(2013,6,12)/864e5-Date.UTC(2011,6,1)/864e5);
  return [day.toISOString().slice(0,10),...rest];
});
const sha='a'.repeat(40),nextSha='b'.repeat(40),prior=parseRevisionZero(html(shift(weekly)),sha);
assert.equal(prior.weekly[0][0],REVISION_ZERO_START);
assert.deepEqual(prior.events,['2013-08-02','2013-09-20']);
assert.throws(()=>parseRevisionZero(html(weekly),sha),/覆盖日期无效/);
assert.equal(prior.htmlSHA256,createHash('sha256').update(html(shift(weekly))).digest('hex'));
assert.throws(()=>parseRevisionZero('const D = {"weekly": [[0]]};',sha),/周度数据格式无效/);
assert.throws(()=>parseRevisionZero(html(shift(weekly).toReversed()),sha),/周度读数无效|覆盖日期无效/);
const pages='https://chaodu211-cell.github.io/earnings-revision/';
const api=url=>url.startsWith(pages+'status.json?t='),page=url=>/^https:\/\/chaodu211-cell\.github\.io\/earnings-revision\/\?t=\d+$/.test(url);
const fetchRows=(rows,visited=[],head=nextSha)=>async url=>{
  if(api(url)){visited.push('status');return {ok:true,json:async()=>({sha:head})};}
  assert.ok(page(url),url);
  visited.push('page');
  return {ok:true,text:async()=>html(rows)};
};
// Same page content: keep the asset even when status.json names a newer commit.
assert.equal(await refreshRevisionZero(fetchRows(shift(weekly)),prior),prior);
const visited=[];
const updated=await refreshRevisionZero(fetchRows(shift([...weekly,['2011-09-16',-1,-1,0],['2011-09-23',-1,1,0]]),visited),prior);
assert.deepEqual(visited,['status','page']);
assert.deepEqual(updated.events,[...prior.events,'2013-10-04']);
assert.equal(updated.through,'2013-10-04');
assert.equal(updated.commitSHA,nextSha);
assert.equal(updated.source,pages);
validateRevisionZeroAsset(updated);
// A scheduled rebuild on the same commit can still bring a new report.
const sameCommit=await refreshRevisionZero(fetchRows(shift([...weekly,['2011-09-16',-1,-1,0]]),[],sha),prior);
assert.equal(sameCommit.through,'2013-09-27');
await assert.rejects(refreshRevisionZero(fetchRows(shift(weekly).slice(0,-1)),prior),/覆盖日早于/);
const revised=shift(weekly);
revised[3][1]=1;
await assert.rejects(refreshRevisionZero(fetchRows(revised),prior),/盈利修正历史零点发生变化/);
await assert.rejects(refreshRevisionZero(async url=>api(url)
  ?{ok:true,json:async()=>({sha:nextSha})}:{ok:false,status:404},prior),/盈利修正页面 HTTP 404/);
await assert.rejects(refreshRevisionZero(async()=>({ok:false,status:503}),prior),/status\.json HTTP 503/);
await assert.rejects(refreshRevisionZero(async url=>api(url)
  ?{ok:true,json:async()=>({})}:assert.fail(url),prior),/提交 SHA 无效/);

assert.equal(previousReportFriday('2026-12-04'),'2026-11-27');
assert.equal(previousReportFriday('2026-12-07'),'2026-12-04');
assert.equal(previousReportFriday('2026-12-10'),'2026-12-04');
assert.equal(previousReportFriday('2026-12-14'),'2026-12-11');

const dates=Array.from({length:740},(_,i)=>new Date(Date.UTC(2010,0,4+i)))
  .filter(day=>day.getUTCDay()>0&&day.getUTCDay()<6).map(day=>day.toISOString().slice(0,10))
  .filter(date=>date!=='2011-07-25');
const fixture={schemaVersion:1,meta:{start:dates[0],end:dates.at(-1),inputHash:'fixture'},dates,
  symbols:[{symbol:'QQQ',underlying:'QQQ',leverage:1},{symbol:'BIL',leverage:0}],
  signalTypes:C.RULES.slice(0,9).map(r=>r.id),signals:dates.map(()=>0),tradable:dates.map(()=>3),
  returns:dates.map(()=>[-.003,0]),costs:dates.map(()=>[0,0])};
const defaults=C.defaults(),key='revisionZeroGateReleaseEnabled';
const config={...defaults,start:dates[1],end:dates.at(-1),bearGateEnabled:true,rules:defaults.rules.map(r=>({...r,action:'ignore'}))};
assert.equal(defaults[key],false);
for(const v of [0,1,'false',null])assert.throws(()=>C.validate({...config,[key]:v},fixture),/零点关闸开关无效/);
assert.throws(()=>C.run(fixture,{...config,[key]:true}),/缺少盈利修正周度数据/);
const noGate={...config,bearGateEnabled:false};
assert.deepEqual(C.run(fixture,{...noGate,[key]:true}).details,C.run(fixture,noGate).details);

const first=dates.indexOf('2011-07-26'),second=dates.indexOf('2011-09-12');
const inWindow=i=>i>=first&&i<second+63;
for(const bearGateMethod of ['ensemble','ma200']){
  const cfg={...config,bearGateMethod,[key]:true};
  // The asset's event list is an audit copy. The engine derives the dates from weekly.
  const source=C.withRevisionInputs(fixture,cfg,{...prior,weekly,events:[]});
  const result=C.run(source,cfg),off=C.run(fixture,{...cfg,[key]:false});
  assert.equal(result.audit.revZeroReleaseDays,second+63-first);
  for(let i=first-1;i<=second+63;i++){
    const p=result.details.points[dates[i+1]],base=off.details.points[dates[i+1]];
    assert.equal(p.signalDate,dates[i]);
    assert.equal(base.bearGate.active,true);
    assert.equal(p.bearGate.active,!inWindow(i));
    assert.equal(p.bearGate.revZeroOff===true,inWindow(i));
  }
  const firstTrade=result.details.points[dates[first+1]];
  assert.ok(firstTrade.targetExposure>off.details.points[dates[first+1]].targetExposure);
  assert.equal(firstTrade.bearGate.revZeroRelease.endDate,dates[first+62]);
  assert.ok(firstTrade.reasons.includes(`盈利修正下修速度见顶零点（报告日 2011-07-22），熊市闸门暂停至 ${dates[first+62]}。`));
  assert.equal(result.details.points[dates[second+1]].bearGate.revZeroRelease.endDate,dates[second+62]);
}

const panel=read('public/custom-inputs.json'),live=read('public/daily-live.json');
const rates=read('public/dgs30.json'),vix=read('public/vix-term-release.json');
const gfsi=read('scripts/fixtures/gfsi-signals-2f55f1d.json'),bb=read('public/bb-oas.json');
const exeter={...read('tracking/registrations/custom-exeter-bb.json').configSnapshot,start:'2007-01-03',end:'2026-12-07'};
function backtest(enabled){
  const cfg={...exeter,[key]:enabled};
  const vixInput=C.hasTriangleCoverage(live.vixTermRelease,vix.through)?live.vixTermRelease:vix;
  const source=C.extendInputs(panel,live.customHistory,rates,vixInput,cfg,gfsi,bb,enabled?asset:undefined);
  assert.equal(source.meta.start,cfg.start);
  assert.ok(source.signalThrough>=cfg.end);
  if(enabled){
    for(const [reportDate,signalDate] of [['2023-01-06','2023-01-09'],['2016-01-08','2016-01-11']]){
      const i=source.dates.indexOf(signalDate),window=source.revisionZeroWindows[i];
      assert.deepEqual(window,{reportDate,signalDate,endDate:source.dates[i+62]});
      assert.notEqual(source.revisionZeroWindows[i-1]?.reportDate,reportDate);
    }
  }
  const result=C.run(source,cfg);
  assert.deepEqual(result.range,{start:cfg.start,end:cfg.end});
  return result;
}

const off=backtest(false),on=backtest(true);
// Captured from unmodified 7417fa9 using the same Exeter settings and fixed date range;
// recaptured 2026-12-11 when the BB cap release began to require QQQ above its 10-day average.
const hash=createHash('sha256');
for(const [date,p] of Object.entries(off.details.points)){
  hash.update(JSON.stringify([date,p.nav,p.holdings,p.cash,p.targetHoldings,p.targetCash,p.exposure,p.targetExposure,p.reasons])+'\n');
}
// Pins depend on the frozen signal panel; the 2026-12-13 panel recomputes red dots and CCC signals.
// Recaptured 2026-12-15: the off-run pins were already stale on main (the off run is identical before and after this change);
// the on-run pins and the 2012 gain changed because the upstream page no longer backfills the 2011-07~2013-07 baseline.
// Recaptured 2026-12-26 (ratio and the 2025 gain): the upstream weekly series was corrected with the EPS read from the report charts.
const legacyPanel=panel.meta.inputHash==='1501c042f02945b78242683f89d0a71e0eff2b36ab27a39dc5ebbe37e51b0833';
const december13=panel.meta.inputHash==='19594e1792d71fb44a3e95499a9e66dc1ecd29fc94ee5d5409b5faa5533909d8';
const [expectedHash,cases]=legacyPanel
  ?['7b05e5322a970da0775446a0e1fa17ba4630b35f8f964158dd1495bc5aa162c5',[[false,off,.905,-.383,1.53],[true,on,.977,-.384,1.59]]]
  :december13
    ?['f6f8e82849b4b8e111787101e1dd23789cf0c8a0ce26208d01b58c7903cbaf1f',[[false,off,.810,-.383,1.48],[true,on,.871,-.383,1.53]]]
    :['17d61082a46d4327e6043c1d60ccada764a459d50f7e95cfc33e95ded79917ad',[[false,off,.812,-.383,1.48],[true,on,.873,-.383,1.53]]];
assert.equal(hash.digest('hex'),expectedHash);
assert.equal(off.audit.revZeroReleaseDays,0);
for(const [enabled,result,cagr,mdd,sharpe] of cases){
  const actual=result.metrics;
  assert.ok(Math.abs(actual.cagr-cagr)<=.002);
  assert.ok(Math.abs(actual.mdd-mdd)<=.002);
  assert.equal(Number(actual.sharpe.toFixed(2)),sharpe);
  console.log(`revision zero ${enabled?'on':'off'} CAGR=${(actual.cagr*100).toFixed(4)}% MDD=${(actual.mdd*100).toFixed(4)}% Sharpe=${actual.sharpe.toFixed(4)} NAV=${actual.mult.toFixed(4)} released=${result.audit.revZeroReleaseDays}`);
}
const ratio=on.metrics.mult/off.metrics.mult;
assert.ok(Math.abs(ratio-(legacyPanel?2.09:1.927))<=.002);
console.log('NAV ratio',ratio.toFixed(5));
for(const [year,approx,precise] of legacyPanel?[[2012,8,7.62],[2016,43,42.98],[2023,39,38.63],[2025,-3,-3.11]]:[[2012,0,0],[2016,43,42.98],[2023,39,38.63],[2025,-3,-2.92]]){
  const growth=r=>r.history.findLast(p=>p.date.startsWith(String(year))).nav/
    r.history.findLast(p=>p.date.startsWith(String(year-1))).nav;
  const gain=(growth(on)/growth(off)-1)*100;
  assert.equal(Math.round(gain),approx);
  assert.ok(Math.abs(gain-precise)<=.2);
  console.log(`${year} on vs off ${gain.toFixed(4)}%`);
}
