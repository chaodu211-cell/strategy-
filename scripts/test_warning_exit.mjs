import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import '../public/custom-backtest.js';

const C=globalThis.CustomBacktest;
const dates=Array.from({length:130},(_,i)=>new Date(Date.UTC(2007,0,1+i)))
  .filter(day=>day.getUTCDay()>0&&day.getUTCDay()<6).map(day=>day.toISOString().slice(0,10));
const mask=(...ids)=>ids.reduce((m,id)=>m|(1<<C.RULES.findIndex(r=>r.id===id)),0);
const makeInput=()=>({schemaVersion:1,meta:{start:dates[0],end:dates.at(-1)},dates,
  symbols:[{symbol:'QQQ',underlying:'QQQ',leverage:1},{symbol:'TQQQ',underlying:'QQQ',leverage:3},{symbol:'BIL',underlying:'BIL',leverage:0}],
  returns:dates.map(()=>[0,0,0]),costs:dates.map(()=>[0,0,0]),tradable:dates.map(()=>7),signals:dates.map(()=>0),
  signalTypes:C.RULES.map(r=>r.id),vixTermRelease:{through:dates.at(-1),events:{}}});
const makeConfig=()=>{
  const c=C.defaults();c.start=dates[1];c.end=dates.at(-1);c.band=0;c.costMultiplier=0;
  for(const r of c.rules)r.action='ignore';
  return c;
};
const rule=(config,id)=>config.rules.find(r=>r.id===id);
const onSignal=(run,i)=>run.details.points[dates[i+1]];

const blue=makeInput(),bc=makeConfig();
Object.assign(rule(bc,'blue'),{action:'blue_ladder',value:2.5,steps:2,exitOnWarning:true});
Object.assign(rule(bc,'ccc_above'),{action:'scale',value:.5});
for(let i=10;i<=54;i++)blue.signals[i]=mask('ccc_above');
blue.signals[12]|=mask('blue');
blue.signals[55]=mask('blue');
blue.signals[57]=mask('blue_soft');
blue.signals[59]=mask('blue','ccc_above');
blue.signals[61]=mask('blue');
const ladder=C.run(blue,bc);
assert.equal(onSignal(ladder,12).signalDate,dates[12]);
assert.equal(onSignal(ladder,12).targetExposure,1.25);
assert.equal(onSignal(ladder,54).targetExposure,1.25,'A credit state already active on entry does not end the hold');
assert.equal(onSignal(ladder,55).targetExposure,2.5,'Tranches accumulate beyond 40 days, up to the configured cap');
assert.equal(onSignal(ladder,57).targetExposure,2.5,'Hollow blue does not affect the solid-blue ladder');
assert.equal(onSignal(ladder,59).targetExposure,.5,'A new credit state wins against same-day blue');
assert.deepEqual(onSignal(ladder,59).warningExit.rules,['blue']);
assert.equal(onSignal(ladder,60).targetExposure,1,'Expired blue tranches cannot reactivate after the warning');
assert.equal(onSignal(ladder,61).blueLadder.count,1,'A new blue starts with a clean count');
const roundTrip=C.validate(JSON.parse(JSON.stringify(ladder.config)),blue);
assert.equal(rule(roundTrip,'blue').exitOnWarning,true);
delete rule(bc,'blue').exitOnWarning;
const fixed=C.run(blue,bc);
assert.equal(onSignal(fixed,54).targetExposure,.5,'The legacy blue window expires after 40 days');
assert.equal(onSignal(fixed,55).blueLadder.count,1);
assert.equal(Object.hasOwn(rule(fixed.config,'blue'),'exitOnWarning'),false);
rule(bc,'red').exitOnWarning=true;
assert.throws(()=>C.validate(bc,blue),/预警退出设置无效/);

const vix=makeInput(),vc=makeConfig();
Object.assign(rule(vc,'triangle'),{action:'scale',priority:99,value:4,days:4,exitOnWarning:true});
Object.assign(rule(vc,'ccc_above'),{action:'scale',value:.5});
Object.assign(rule(vc,'ccc_top'),{action:'scale',value:.7,days:5});
Object.assign(rule(vc,'red'),{action:'flat',priority:99,days:1});
for(const i of [12,24,32,44])vix.vixTermRelease.events[dates[i]]={blue_date:dates[i-1],wait:1,s41:1};
for(let i=10;i<=19;i++)vix.signals[i]=mask('ccc_above');
vix.signals[20]=mask('ccc_top','ccc_above');
vix.signals[25]=mask('ccc_above');
vix.signals[32]=mask('red');
vix.signals[44]=mask('ccc_stress');
vc.cccStressBlueLimitEnabled=true;
const reversal=C.run(vix,vc);
assert.equal(onSignal(reversal,12).targetExposure,4);
assert.equal(onSignal(reversal,17).targetExposure,4,'Hold extends beyond the old duration');
assert.equal(onSignal(reversal,20).targetExposure,.35,'Use the existing credit stack on exit');
assert.deepEqual(onSignal(reversal,20).warningExit.rules,['triangle']);
assert.equal(onSignal(reversal,25).targetExposure,.5,'A warning can end the hold earlier than the old duration');
assert.notEqual(onSignal(reversal,26).winningRule,'triangle');
assert.equal(onSignal(reversal,32).targetExposure,0);
assert.notEqual(onSignal(reversal,33).winningRule,'triangle','A same-day red prevents the old VIX signal from entering later');
assert.equal(onSignal(reversal,44).targetExposure,3,'CCC cap applies before the full VIX position is established');
assert.equal(onSignal(reversal,45).targetExposure,4);
assert.equal(onSignal(reversal,50).targetExposure,4);

const read=name=>JSON.parse(readFileSync(new URL('../'+name,import.meta.url),'utf8'));
const registered=read('tracking/registrations/custom-exeter.json').configSnapshot;
const panel=C.extendInputs(read('public/custom-inputs.json'),null,read('public/dgs30.json'),read('public/vix-term-release.json'),registered);
if(panel.meta.inputHash==='1501c042f02945b78242683f89d0a71e0eff2b36ab27a39dc5ebbe37e51b0833'){
  const current=C.run(panel,registered);
  assert(Math.abs(current.metrics.cagr-.7334503835193478)<1e-9);
  const hold=structuredClone(registered);
  rule(hold,'triangle').exitOnWarning=true;
  const trial=C.run(panel,hold);
  assert(Math.abs(trial.metrics.cagr-.7849035118440979)<1e-9);
  assert(Math.abs(trial.metrics.mdd+.4558981426666807)<1e-9);
  assert.equal(trial.audit.financingDays,725);
}
console.log('Warning exit: blue ladder and VIX duration, same-day warnings, credit edges, new entries and Exeter replay verified.');
