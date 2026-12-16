// 鲁棒性检验脚本的自检：默认常数下替换后的引擎与原引擎结果一致；替换和参数写入确实生效。
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {loadEngine, run, clone, rule} from './robustness/lib.mjs';
import {KNOBS, applyValues, grid} from './robustness/knobs.mjs';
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
console.log('robustness ok');
