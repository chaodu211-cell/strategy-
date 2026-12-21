import assert from 'node:assert/strict';
import {fitWarnings,bbReading,vixSummary,revisionSummary,gfsiSummary} from '../lib/upstream-summary.js';

const n=300,dates=Array.from({length:n},(_,i)=>new Date(Date.UTC(2025,0,1)+i*86400000).toISOString().slice(0,10));
const fill=v=>Array(n).fill(v),flag=i=>{const f=fill(false);if(i!==null)f[i]=true;return f;};
const D={as_of:dates.at(-1),regime:'极度恐慌',temperature:14.6,temperature_fast:16.2,blue_threshold:21.8,vix_threshold:30,sell_threshold:80.25,
  validity:{th_ad_now:82.6,retest:{ma:50,current:[],latest:null}},macro:{repricing:false,real_rate:2.8,chg:.5,pct:90,lvl_pct:97},bear:{now:false,ma:200},
  series:{dates,temperature_sell:fill(31.1),tdc:fill(84.3),vix:fill(23.8),ndx:[...fill(100).slice(1),84]},
  alerts:{flags:{hot:flag(100),hot_ad:flag(n-5),cold:flag(50),cold_soft:flag(null),tdc:flag(20)}}};
const fit=fitWarnings(D),byId=Object.fromEntries(fit.warnings.map(w=>[w.id,w]));
assert.equal(byId.red.level,'active','空心红点 4 日前，仍在离场窗口');
assert.match(byId.red.status,/空心红点/);
assert.equal(byId.blue.level,'watch','蓝点温度低于门槛但 VIX 未到 30');
assert.match(byId.blue.status,/等待 VIX/);
assert.equal(byId.yellow.level,'watch');
assert.match(byId.yellow.status,/超过 13%/);
assert.equal(byId.retest.level,'clear');
assert.equal(fit.blueTemperature,16.2);

const bb=bbReading({cur:{date:'2026-12-15',s:2.41,ma200:1.79,ma10:2.2,prev_ma10:2.13,confirmation:'x',stress_cap:'y'}});
assert.equal(bb.above200,true);assert.equal(bb.falling,false);
assert.equal(bbReading(null),null);

const v=vixSummary({through:dates.at(-1),events:{[dates[200]]:{blue_date:dates[190],wait:10,s41:1}}},dates);
assert.equal(v.age,n-1-200);assert.equal(v.active,false);
const v2=vixSummary({through:dates.at(-1),events:{[dates[n-3]]:{blue_date:dates[n-10],wait:7}}},dates);
assert.equal(v2.active,true);

const r=revisionSummary({through:'2026-12-11',weekly:[['2026-12-04',-1,-2,0],['2026-12-11',-1.5,-1,0]],events:[]},dates);
assert.equal(r.watch,true);assert.equal(r.active,false);

const daily='date,gfsi,up,n,riskoff,mkt,pct3y\n'+dates.slice(-25).map((d,i)=>`${d},-0.1,7,31,0,100,${60+i}`).join('\n');
const signals=`date,kind,verdict,pct3y\n${dates[n-40]},顶部预警,误报,40\n${dates[n-10]},底部信号,待验证,81`;
const g=gfsiSummary(daily,signals,{through:dates.at(-1),events:{[dates[n-10]]:true}},dates);
assert.equal(g.pct3y,84);assert.equal(g.bottomAge,9);assert.equal(g.bottomActive,true);assert.equal(g.lastTop.date,dates[n-40]);
const gr=gfsiSummary(daily,signals,{through:dates.at(-1),events:{[dates[n-10]]:true},restarts:{[dates[n-4]]:true}},dates);
assert.equal(gr.lastBottom,dates[n-4],'红边重启窗口，视为最近底部');assert.equal(gr.bottomAge,3);assert.equal(gr.bottomRestart,true);assert.equal(gr.lastSignal,dates[n-10]);
assert.equal(g.bottomRestart,false);
console.log('upstream summary tests passed');
