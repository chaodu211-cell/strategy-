import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {carriedRow,holdBb,provisionalRows,outages,outageTarget,mustHalve} from '../lib/provisional.js';
import {advanceLedger,queueTargets} from '../lib/forward-ledger.js';
import {verdict} from './check-freshness.mjs';
import {plan} from './watchdog.mjs';
import {withObserved} from '../lib/validation-history.js';
import '../public/market-calendar.js';
const M=globalThis.MarketCalendar,STRESS=1<<7,ABOVE=1<<8,TOP=1<<5,RED=1;
// 断更的来源：一次性信号视为没有，持续状态保持。
const last={date:'2026-12-22',signals:RED|TOP|STRESS|ABOVE,tdc:44,readings:[50,44,13,12,99,'2026-12-21']};
const none=carriedRow(last,{date:'2026-12-23'},{fit:null,credit:null},-.1);
assert.equal(none.signals,STRESS|ABOVE);assert.equal(none.tdc,44);assert.deepEqual(none.readings.slice(2),[13,12,99,'2026-12-21']);assert.equal(none.creditCarried,true);
const onlyFit=carriedRow(last,{date:'2026-12-23'},{fit:null,credit:{top:true,bot:false,stress:false,above200:false,spread:9,ma200:10,percentile:50,observationDate:'2026-12-22'}},0);
assert.equal(onlyFit.signals,TOP);assert.equal(onlyFit.creditCarried,undefined);
const held=holdBb({dates:['a','b','c'],bbReadings:[{x:1},{x:2},{x:3}]},[{creditCarried:true},{creditCarried:true}]);
assert.deepEqual(held.bbReadings,[{x:1},{x:1},{x:1}]);
assert.throws(()=>provisionalRows({symbols:[],last,through:'2026-12-24',marketRows:[],best:null,credit:null,creditThrough:null}),/行情未覆盖/);
// CCC 断 4 天不减，断满 5 天权益砍半、其余现金，不清仓。
const cover=observed=>({price:'x',fit:'2026-12-31',vix:'2026-12-31',gfsi:'2026-12-31',credit:M.creditThrough(observed),creditObserved:observed});
const target={signalDate:'2026-12-31',weights:{TQQQ:4/3,BIL:-1/3},reasons:['常规理由'],state:'s'};
const four=outageTarget(target,outages(cover('2026-12-23'),'2026-12-31',['fit','credit']),'2026-12-31');
assert.equal(four.provisional.frozen[0].missing,4);assert.deepEqual(four.weights,target.weights);assert.equal(four.reasons.at(-1),'常规理由');
const five=outageTarget(target,outages(cover('2026-12-22'),'2026-12-31',['fit','credit']),'2026-12-31');
assert.equal(five.provisional.halved,true);assert.ok(Math.abs(five.weights.TQQQ-2/3)<1e-12&&Math.abs(five.weights.BIL-1/3)<1e-12);
const again=outageTarget(five,five.provisional.frozen,'2027-01-04');
assert.deepEqual(again.weights,five.weights,'连续断更不重复砍半');assert.equal(again.reasons.length,2);
assert.equal(mustHalve(outages({...cover('2026-12-30'),gfsi:'2026-12-01'},'2026-12-31',['gfsi','credit'])),false,'其他来源断更不砍仓');
assert.equal(outageTarget(target,[],'2026-12-31'),target);
// 账本：真实目标替换同日沿用目标，反过来不行；内容不变时首次观测时间不变。
const base=()=>({startDate:'2026-12-01',strategies:[{id:'a',band:.05,points:[],lastDate:null,amounts:{BIL:1},pending:null}]});
const real={signalDate:'2026-12-22',weights:{TQQQ:1,BIL:0}},carried=outageTarget(real,[{id:'credit',name:'CCC 利差',through:'2026-12-21',missing:1}],'2026-12-22');
let s=queueTargets(base(),{a:carried},'2026-12-23T18:00:00Z');
assert.equal(queueTargets(s,{a:carried},'2026-12-23T19:00:00Z').strategies[0].pending.observedAt,'2026-12-23T18:00:00Z');
s=queueTargets(s,{a:real},'2026-12-23T19:00:00Z');assert.equal(s.strategies[0].pending.provisional,undefined);
assert.equal(queueTargets(s,{a:carried},'2026-12-23T20:00:00Z').strategies[0].pending.provisional,undefined);
// 停价 5 天：目标砍半排队；价格补齐后，早先的收盘仍按当时的目标，砍半只用于其后的收盘。
const price=(date,v)=>({date,closeAt:M.closeAt(date),prices:{TQQQ:v,BIL:100},costs:{TQQQ:.0002,BIL:.0002},tradable:{TQQQ:true,BIL:true}});
let p=queueTargets(base(),{a:{signalDate:'2026-12-21',weights:{TQQQ:1,BIL:0}}},'2026-12-22T01:00:00Z');
const rows=[price('2026-12-21',10),price('2026-12-22',10)];
p=advanceLedger(p,rows,{observedAt:'2026-12-23T01:00:00Z'});
p=queueTargets(p,{a:{signalDate:'2026-12-22',weights:{TQQQ:1,BIL:0}}},'2026-12-23T01:00:00Z');
p=queueTargets(p,{a:outageTarget(p.strategies[0].pending,outages({price:'2026-12-22'},'2026-12-30',['price']),'2026-12-30')},'2026-12-31T18:00:00Z');
assert.equal(p.strategies[0].earlier.signalDate,'2026-12-22');
for(const d of ['2026-12-23','2026-12-24','2026-12-28','2026-12-29','2026-12-30','2026-12-31'])rows.push(price(d,10));
p=advanceLedger(p,rows,{observedAt:'2027-01-01T01:00:00Z'});
const share=d=>p.strategies[0].points.find(x=>x.date===d).weights.TQQQ;
assert.ok(share('2026-12-30')>.99);assert.ok(Math.abs(share('2026-12-31')-.5)<.01);assert.equal(p.strategies[0].earlier,undefined);
// 发布后的检查只在收盘前判失败。
const status=t=>({status:'ok',warnings:[],checkedAt:t,coverage:cover('2026-12-18')});
const late={...status('2026-12-23T18:30:00Z'),coverage:{...cover('2026-12-18'),price:'2026-12-22'}};
assert.equal(verdict(late,Date.parse('2026-12-23T18:31:00Z')).fail,true);
assert.equal(verdict(late,Date.parse('2026-12-23T03:00:00Z')).fail,false);
// 看守：上游落后先跑上游；上游齐了而目标没跟上，只跑本站；都齐了不动。
const ok={price:'2026-12-22',fit:'2026-12-22',vix:'2026-12-22',gfsi:'2026-12-22',credit:'2026-12-22',creditObserved:'2026-12-21',river:'2026-12-22'},now=Date.parse('2026-12-23T18:30:00Z');
const ledger=(signalDate,coverage=ok)=>({status:{status:'ok',checkedAt:'2026-12-23T18:00:00Z',coverage},strategies:[{name:'Exeter',configSnapshot:{},pending:{signalDate}}]});
assert.equal(plan({upstream:ok,ledger:ledger('2026-12-22'),now}).settled,true);
assert.deepEqual(plan({upstream:ok,ledger:ledger('2026-12-21'),now}).upstreamRuns,[]);
assert.equal(plan({upstream:ok,ledger:ledger('2026-12-21'),now}).needUpdate,true);
assert.deepEqual(plan({upstream:{...ok,credit:'2026-12-21',creditObserved:'2026-12-18'},ledger:ledger('2026-12-21'),now}).upstreamRuns,['ccc-spread/daily.yml']);
// 砍半写进敞口链条，且只写一次。
const steps=outageTarget({...target,allocationBreakdown:{baseExposure:3,steps:[{label:'GFSI',kind:'target',value:4,before:3,after:4}],skipped:[]}},five.provisional.frozen,'2026-12-31');
assert.deepEqual(outageTarget(steps,five.provisional.frozen,'2027-01-04').allocationBreakdown.steps.map(x=>x.after),[4,2]);
// 样本外序列从第一次按断更办法成交起改接账本，净值在接点连续。
const replay=['a','b','c','d'].map((date,i)=>({date,nav:2+i,replayed:true}));
const observed=[{date:'a',nav:1},{date:'b',nav:1.5},{date:'c',nav:1.2,provisional:{}},{date:'d',nav:1.8}];
assert.deepEqual(withObserved(replay,observed).map(p=>+p.nav.toFixed(6)),[2,3,2.4,3.6]);
assert.equal(withObserved(replay,observed.slice(0,2)),replay);
const old=ledger('2026-12-22');delete old.status.coverage;assert.equal(plan({upstream:ok,ledger:old,now}).settled,true);
console.log('outage tests passed');
