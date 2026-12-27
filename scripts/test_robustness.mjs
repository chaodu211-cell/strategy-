// 鲁棒性检验脚本的自检：默认常数下替换后的引擎与原引擎结果一致；替换和参数写入确实生效。
import assert from 'node:assert/strict';
import {readFile, writeFile, mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {loadEngine, loadDelayEngine, run, clone, rule, scaledStats, sameRisk, newSignals, shiftSignals, fingerprint} from './robustness/lib.mjs';
import {KNOBS, applyValues, grid, jointDraws} from './robustness/knobs.mjs';
import '../public/custom-backtest.js';

const tracked = JSON.parse(await readFile(new URL('../tracking/registrations/custom-exeter-bb.json', import.meta.url))).configSnapshot;
const cfg = {...clone(tracked), start: '2021-01-04', end: '2023-06-30'};
const nav = r => r.history.at(-1).nav;

const original = run(globalThis.CustomBacktest, cfg), patched = run(loadEngine({}), cfg);
assert.equal(nav(patched), nav(original), '默认常数下替换后的引擎应与原引擎逐位一致');

const c2 = clone(cfg), engine = applyValues(c2, {'triangle.days': 34, 'engine.mom.lookback': 105, 'engine.mom.onBp': 60});
assert.equal(rule(c2, 'triangle').days, 34);
assert.deepEqual(engine, {mom: {lookback: 105, onBp: 60, offBp: 48}});
assert.notEqual(nav(run(loadEngine(engine), cfg)), nav(original), '改动量回看应改变结果');

assert.equal(new Set(KNOBS.map(k => k.id)).size, KNOBS.length, '参数 id 不能重复');
const days = KNOBS.find(k => k.id === 'triangle.days');
assert.deepEqual([grid(days, 40)[0], grid(days, 40).at(-1), grid(days, 40).length], [32, 48, 17]);
for (const k of KNOBS) for (const v of [0.25, 0.7, 3, 14, 126, 200]) {
  const wide = grid(k, v, 0.5);
  assert.deepEqual(grid(k, v), wide.filter(x => Math.abs(x - v) <= v * 0.2 + 1e-9), '收窄扫描只能少点，不能换点');
}
// 结果指纹：同样的条件相同；设置、信号文件或引擎输入变了就不同
const fp = (c, i) => fingerprint(i, {cfg: c});
assert.equal(fp(cfg), fp(clone(cfg)));
assert.notEqual(fp(cfg), fp({...cfg, band: 0.2}));
const altGfsi = join(await mkdtemp(join(tmpdir(), 'rob-')), 'gfsi.json');
await writeFile(altGfsi, await readFile(new URL('../public/gfsi-signals.json', import.meta.url)));
assert.equal(fp(cfg, {gfsi: altGfsi}), fp(cfg), '内容相同、路径不同的输入指纹相同');
await writeFile(altGfsi, '{}');
assert.notEqual(fp(cfg, {gfsi: altGfsi}), fp(cfg));
assert.ok(grid(KNOBS.find(k => k.id === 'band'), 0.25).every(v => v <= 0.25));
// 延迟引擎：不延迟时与原引擎逐位一致；晚一天时结果改变
const E = loadDelayEngine();
E.setLag(() => 1);
assert.equal(nav(run(E.C, cfg)), nav(original), '延迟引擎在 lag=1 时应与原引擎逐位一致');
E.setLag(() => 2);
assert.notEqual(nav(run(E.C, cfg)), nav(original), '晚一天执行应改变结果');

// 联合扰动抽样：同一种子结果相同；每个参数都在 ±20% 内
const cur = {'triangle.days': 40, 'gfsi.value': 3};
const d1 = jointDraws(cur, {}, 5, 20261212, 0.2), d2 = jointDraws(cur, {}, 5, 20261212, 0.2);
assert.deepEqual(d1, d2);
assert.ok(d1.every(v => v['triangle.days'] >= 32 && v['triangle.days'] <= 48 && Number.isInteger(v['triangle.days']) && Math.abs(v['gfsi.value'] - 3) <= 0.6 + 1e-9));
// 后加的参数各用一串随机数：多一个参数，别的参数抽到的数不变
const withAccel = {...cur, 'rev_accel.value': 4}, drop = v => Object.fromEntries(Object.entries(v).filter(([k]) => !k.startsWith('season.')));
const d3 = jointDraws(withAccel, {}, 5, 20261212, 0.2), d4 = jointDraws({...withAccel, 'season.value': 1}, {}, 5, 20261212, 0.2);
assert.deepEqual(d4.map(drop), d3);
assert.ok(d4.every(v => Math.abs(v['season.value'] - 1) <= 0.2 + 1e-9 && Math.abs(v['season.value'] - v['rev_accel.value'] / 4) > 1e-9));
// 延迟引擎也吃引擎常数：不延迟时与换过常数的引擎一致
const K = {mom: {lookback: 105}}, EK = loadDelayEngine(K);
EK.setLag(() => 1);
assert.equal(nav(run(EK.C, cfg)), nav(run(loadEngine(K), cfg)));

// 缩放：×1 与原指标一致；同风险比较：同一批扰动收益为 0，纯加杠杆不算变好，太深的判不过
const near = (a, b, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${a} ≠ ${b}`);
const one = scaledStats(original.history, [0.5, 1]);
near(one[1][0], original.metrics.cagr); near(one[1][1], original.metrics.mdd);
assert.ok(one[0][1] > one[1][1], '减半后回撤应更浅');
const S = [0.5, 1, 1.5], line = (r, d) => S.map(s => [r * s, -d * s]);
const b = Array.from({length: 40}, (_, i) => line(0.4 + i / 1000, 0.3 + i / 1000));
near(sameRisk(b, b, S).gain, 0);
const lev = b.map(r => S.map((s, i) => [r[i][0] * 1.25, r[i][1] * 1.25]));
near(sameRisk(b, lev, S).gain, 0); near(sameRisk(b, lev, S).scale, 0.8);
assert.ok(sameRisk(b, b.map(r => r.map(([c, d]) => [c * 1.1, d])), S).gain > 0);
assert.equal(sameRisk(b, b.map(r => r.map(([c, d]) => [c, d * 3])), S).gain, null);

// 错位对照：找得出新启用的信号；平移只动这些信号、次数不变，平移 0 天或一整圈时结果不变
const off = clone(cfg); rule(off, 'red').action = 'ignore'; rule(off, 'triangle').action = 'ignore';
assert.deepEqual(newSignals(off, cfg), ['red', 'triangle']);
assert.deepEqual(newSignals(cfg, cfg), []);
const shifted = k => run(globalThis.CustomBacktest, cfg, {}, undefined, shiftSignals(['red', 'triangle'], k));
assert.equal(nav(shifted(0)), nav(original));
assert.notEqual(nav(shifted(100)), nav(original));
const toy = {dates: ['2021-01-01', '2021-01-04', '2021-01-05', '2021-01-06', '2021-01-07'], signals: [1, 1 | 4, 4, 0, 1], meta: {end: '2021-01-07'},
  vixTermRelease: {events: {'2021-01-01': true, '2021-01-07': true}}, bbReadings: [0, 1, 0, 0, 0].map(x => ({falling: !!x, confirmed: !!x}))};
const moved = shiftSignals(['red', 'triangle', 'bbFalling'], 1)(toy, {start: '2021-01-04', end: '2021-01-07'});
assert.deepEqual(moved.signals, [1, 1 | 4, 4 | 1, 0, 0]);
assert.deepEqual(moved.vixTermRelease.events, {'2021-01-01': true, '2021-01-04': true});
assert.deepEqual(moved.bbReadings.map(x => x.falling), [false, false, true, false, false]);
assert.deepEqual(moved.bbReadings.map(x => x.confirmed), [false, true, false, false, false]);

// 加速灯、财报季灯：新启用时算新信号，平移时整串错开，不动另一盏
const lights = {...clone(cfg), rules: [...clone(cfg.rules), {id: 'rev_accel', action: 'long', value: 4, days: 1, priority: 65}, {id: 'season', action: 'short', value: 1, days: 1, priority: 1}]};
assert.deepEqual(newSignals(cfg, lights), ['rev_accel', 'season']);
const lamps = {...toy, revisionAccel: ['a', 'b', 'c', 'd', 'e'], season: ['1', '2', '3', '4', '5']}, turned = shiftSignals(['season'], 1)(lamps, {start: '2021-01-04', end: '2021-01-07'});
assert.deepEqual([turned.season, turned.revisionAccel], [['1', '5', '2', '3', '4'], lamps.revisionAccel]);
const shorting = k => run(globalThis.CustomBacktest, lights, {}, undefined, shiftSignals(['season'], k));
assert.notEqual(nav(shorting(0)), nav(shorting(100)));
// 受伤做空看的是同一盏灯：从财报季灯换过来、或两条一起开，都算新启用，平移同一串；它的倍数另用一串随机数
const swap = {...lights, rules: lights.rules.map(r => r.id === 'season' ? {id: 'season_hurt', action: 'short', value: 1, days: 1, priority: 2} : r)}, both = {...lights, rules: [...lights.rules, swap.rules.at(-1)]};
assert.deepEqual([newSignals(lights, swap), newSignals(lights, both), newSignals(swap, both)], [['season_hurt'], ['season_hurt'], ['season']]);
assert.deepEqual(shiftSignals(['season_hurt'], 1)(lamps, {start: '2021-01-04', end: '2021-01-07'}).season, turned.season);
const d5 = jointDraws({...withAccel, 'season.value': 1, 'season_hurt.value': 1}, {}, 5, 20261212, 0.2);
assert.deepEqual(d5.map(v => Object.fromEntries(Object.entries(v).filter(([k]) => !k.startsWith('season_hurt.')))), d4);
assert.ok(d5.every(v => Math.abs(v['season_hurt.value'] - 1) <= 0.2 + 1e-9 && Math.abs(v['season_hurt.value'] - v['season.value']) > 1e-9));

// Exeter-River（16 套平均）也能跑
const river = {...clone(cfg), ensemble: {id: 'river-16', scale: 0.85}, end: '2021-12-31'};
assert.ok(nav(run(globalThis.CustomBacktest, river)) > 0);
console.log('robustness ok');
