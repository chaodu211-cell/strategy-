import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import '../public/custom-backtest.js';
import {frozenInputs,summary} from './robustness/lib.mjs';

// GFSI限高: while credit is above its 200-day line and the CCC stress cap is not yet on, a winning GFSI target
// takes the stress cap's formula and release. The 2011-08-08 trigger is the case it exists for.
const C=globalThis.CustomBacktest,key='gfsiAboveCapEnabled';
const state=JSON.parse(readFileSync(new URL('../tracking/state.json',import.meta.url)));
const exeter=state.strategies.find(s=>s.id==='custom-exeter-bb').configSnapshot;
assert.equal(C.defaults()[key],false);
assert.equal(C.validate(exeter)[key],false,'Registered versions without the key stay off');
for(const v of [0,1,'true',null])assert.throws(()=>C.validate({...exeter,[key]:v}),/开关无效/);
assert.throws(()=>C.validate({...exeter,cccStressBlueLimitEnabled:false,[key]:true}),/需先开启CCC压力位蓝点限制/);

const I=frozenInputs();
const run=(cfg,events)=>{
  const data=C.extendInputs(I.panel,null,I.rates,I.vix,cfg,{...I.gfsi,events},I.bb,I.rz);
  return C.run(data,{...cfg,end:data.meta.end});
};
const events={'2011-08-08':true};
const legacy=run(exeter,events),off=run({...exeter,[key]:false},events),on=run({...exeter,[key]:true},events);
assert.deepEqual(off.history,legacy.history,'Off reproduces registered behavior');
const capped=Object.entries(on.details.points).filter(([,p])=>p.cccStressBlueLimit?.gfsiAbove&&p.cccStressBlueLimit.applied);
assert.ok(capped.length>0,'The 2011 trigger is capped');
for(const [day,p] of capped){
  const c=p.cccStressBlueLimit;
  assert.ok(p.state.includes('GFSI限高'),day);
  assert.ok(c.exposure<=Math.min(3,c.cap)+1e-9&&c.exposure<c.originalExposure,day);
}
const first=capped[0][0];
assert.ok(on.details.points[first].targetExposure<off.details.points[first].targetExposure-1,'Cap lowers the 4x target');
const [a,b]=[summary(off,'2016-10-21').full,summary(on,'2016-10-21').full];
assert.ok(b.mdd>a.mdd+.03,`2011 drawdown improves: ${a.mdd} -> ${b.mdd}`);
const early=Object.keys(on.details.points).filter(d=>d<'2011-08-08');
assert.deepEqual(early.map(d=>on.details.points[d].nav),early.map(d=>off.details.points[d].nav),'No effect before the trigger');
console.log(JSON.stringify({gfsiAboveCap:true,cappedDays:capped.length,first,mdd:[+a.mdd.toFixed(3),+b.mdd.toFixed(3)]}));
