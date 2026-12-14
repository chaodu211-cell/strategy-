import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import '../public/custom-backtest.js';
import {frozenInputs} from './robustness/lib.mjs';

// The blue dot's not-lower comparison (one checkbox, blueCappedCompareEnabled follows it) takes both sides after the
// CCC stress cap / GFSI限高 (and its release). Blue no longer steps aside for a GFSI 4x that is then capped below blue's own target.
const C=globalThis.CustomBacktest,key='blueCappedCompareEnabled';
const state=JSON.parse(readFileSync(new URL('../tracking/state.json',import.meta.url)));
const exeter=state.strategies.find(s=>s.id==='custom-exeter-bb').configSnapshot;
assert.equal(C.defaults()[key],true,'New settings compare after the caps');
assert.equal(C.validate(exeter)[key],false,'Registered versions without the key stay off');
for(const v of [0,1,'true',null])assert.throws(()=>C.validate({...exeter,[key]:v}),/开关无效/);

const I=frozenInputs();
const run=cfg=>{
  const data=C.extendInputs(I.panel,null,I.rates,I.vix,cfg,I.gfsi,I.bb,I.rz);
  return C.run(data,{...cfg,end:data.meta.end});
};
// Exeter's GFSI (priority 99, 40 days) never meets this case; GFSI held 53 days under the blue dot, as in 设置_12, does.
const base={...exeter,gfsiAboveCapEnabled:true,rules:exeter.rules.map(r=>r.id==='gfsi'?{...r,days:53,priority:94}:r)};
const legacy=run(base),off=run({...base,[key]:false}),on=run({...base,[key]:true});
assert.deepEqual(off.history,legacy.history,'Off reproduces the engine without the switch');
const days=Object.keys(on.details.points);
const switched=days.filter(d=>on.details.points[d].blueComparison?.selected&&!off.details.points[d].blueComparison?.selected);
assert.ok(switched.length>0,'Blue takes over some capped GFSI days');
for(const d of switched){
  const b=on.details.points[d].blueComparison,o=off.details.points[d];
  assert.equal(o.blueComparison.baselineRule,'gfsi',d);
  assert.ok(b.blueExposure+1e-9>=b.baselineExposure,d);
}
const first=switched[0];
const before=days.filter(d=>d<first);
assert.deepEqual(before.map(d=>on.details.points[d].nav),before.map(d=>off.details.points[d].nav),'No effect before the first switched day');
// Without the stress cap there is nothing to apply: on and off are the same run.
const noCap={...exeter,cccStressBlueLimitEnabled:false,cccStressBbReleaseEnabled:false};
assert.deepEqual(run({...noCap,[key]:true}).history,run({...noCap,[key]:false}).history,'No-op without the stress cap');
console.log(JSON.stringify({blueCappedCompare:true,switchedDays:switched.length,first,last:switched.at(-1)}));
