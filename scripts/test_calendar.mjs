import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import '../public/market-calendar.js';
const M=globalThis.MarketCalendar,at=s=>Date.parse(s);
// 日历与冻结面板里 20 年的真实交易日逐日一致。
const dates=JSON.parse(readFileSync(new URL('../public/custom-inputs.json',import.meta.url))).dates;
const built=[];for(let d=dates[0];d<=dates.at(-1);d=M.next(d))built.push(d);
assert.deepEqual(built,dates);
assert.equal(M.closeAt('2026-11-27'),'2026-11-27T13:00:00-05:00');
assert.equal(M.closeAt('2026-12-24'),'2026-12-24T13:00:00-05:00');
assert.equal(M.closeAt('2026-07-06'),'2026-07-06T16:00:00-04:00');
assert.equal(M.closeMs('2026-12-24'),at('2026-12-24T18:00:00Z'));
assert.equal(M.next('2026-12-24'),'2026-12-28');
const all=d=>({price:d,fit:d,vix:d,gfsi:d,credit:d,creditObserved:d});
// 收盘当晚缺最新一天是正常等待；到下一次收盘前 3 小时仍缺才算断更。
assert.equal(M.check(all('2026-12-21'),at('2026-12-22T23:00:00Z')).state,'waiting');
assert.equal(M.check(all('2026-12-21'),at('2026-12-23T17:59:00Z')).state,'waiting');
assert.equal(M.check(all('2026-12-21'),at('2026-12-23T18:00:00Z')).state,'stale');
assert.equal(M.check(all('2026-12-22'),at('2026-12-23T18:00:00Z')).state,'ok');
// 半日市的窗口从 10:00 开始。
assert.equal(M.check(all('2026-12-22'),at('2026-12-24T14:59:00Z')).state,'waiting');
assert.equal(M.check(all('2026-12-22'),at('2026-12-24T15:00:00Z')).state,'stale');
// 缺两天任何时候都是断更；CCC 用前一交易日读数。
assert.equal(M.check({credit:M.creditThrough('2026-12-18')},at('2026-12-23T22:00:00Z')).stale[0].missing,2);
assert.equal(M.check({credit:M.creditThrough('2026-12-21')},at('2026-12-23T18:30:00Z')).state,'ok');
// 日更任务停跑。
assert.equal(M.check(all('2026-12-22'),at('2026-12-23T18:30:00Z'),'2026-12-22T14:00:00Z').stale[0].id,'job');
console.log('calendar tests passed');
