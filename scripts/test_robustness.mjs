// 鲁棒性检验脚本的自检：默认常数下替换后的引擎与原引擎结果一致；替换和参数写入确实生效。
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {loadEngine, loadDelayEngine, run, clone, rule} from './robustness/lib.mjs';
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
assert.deepEqual([grid(days, 40)[0], grid(days, 40).at(-1), grid(days, 40).length], [20, 60, 41]);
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
console.log('robustness ok');
