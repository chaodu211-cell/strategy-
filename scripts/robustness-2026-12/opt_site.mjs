// 优化方案的网站引擎核对。引擎源码一字不改，只换信号输入：把 opt_site.py 导出的 16 份信号表逐份喂给网站引擎，
// 目标资金权重取平均、乘仓位系数，再按网站 run() 的成交、费用、融资规则算净值。
import {readFile, writeFile} from 'node:fs/promises';
import {WORK, config, inputs, loadEngine} from './site.mjs';

const C = loadEngine();
const FIN = 0.05;
const {members, sigEnd} = JSON.parse(await readFile(`${WORK}/opt_site_in.json`, 'utf8'));
const src0 = inputs(C, config);
const end = src0.meta.end;

function withSignals(src, m) {
  const signals = src.signals.slice();
  for (let t = 0; t <= sigEnd; t++) signals[t] = m.mask[t];
  return {
    ...src, signals,
    vixTermRelease: {...src.vixTermRelease, events: Object.fromEntries(m.tri.map(d => [d, {blue_date: '2000-01-03', wait: 1, s41: 1}]))},
    gfsiSignals: {...src.gfsiSignals, events: Object.fromEntries(m.gfsi.map(d => [d, true])), restarts: {}},
    revisionZeroWindows: src.dates.map((d, t) => m.rz[t] ? {reportDate: d, signalDate: d, endDate: d} : null),
  };
}

function targets(src, cfg) {
  const last = C.RULES.map(() => -1e9);
  const stop = src.dates.findLastIndex(d => d <= (src.signalThrough ?? cfg.end));
  return Array.from({length: stop + 1}, (_, t) => C.resolveTarget(src, cfg, t, last));
}

function average(src, cfg, list, {band, scale}) {
  const bil = src.symbols.findIndex(s => s.symbol === 'BIL');
  const stop = src.dates.length - 1, sig = list[0].length - 1, start = src.dates.findIndex(d => d >= cfg.start);
  const mean = list[0].map((_, t) => {
    const w = src.symbols.map((_, j) => j === bil ? 0 : scale * list.reduce((a, x) => a + x[t].weights[j], 0) / list.length);
    w[bil] = 1 - w.reduce((a, b) => a + b, 0);
    return w;
  });
  const enter = (t, p) => list.some(x => ['vixReversalSignalDate', 'gfsiSignalDate'].some(k => x[t][k] && x[t][k] !== x[p][k]));
  const at = t => Math.min(t, sig);
  let h = mean[at(start - 1)].slice();
  const history = [], turnover = [];
  for (let t = start; t <= stop; t++) {
    const w = mean[at(t - 1)];
    if (t > start) {
      const days = (Date.parse(src.dates[t]) - Date.parse(src.dates[t - 1])) / 864e5;
      h = h.map((v, j) => j === bil && v < 0 ? v * (1 + FIN * days / 365) : v ? v * (1 + src.returns[t][j]) : 0);
    }
    let nav = h.reduce((a, b) => a + b, 0), turn = 0;
    const now = h.map(v => v / nav), d = w.map((v, j) => Math.abs(v - now[j]));
    const go = enter(at(t - 1), at(Math.max(0, t - 2))) && d.some(x => x > 1e-9);
    if (t > start && (go || Math.max(...d) > band + 1e-12 || w.some((v, j) => (v > 1e-9) !== (now[j] > 1e-9)))) {
      const cost = d.reduce((a, x, j) => a + x * (x === 0 || j === bil && (now[bil] < 0 || w[bil] < 0) ? 0 : src.costs[t][j]), 0);
      nav *= 1 - cost;
      h = w.map(v => v * nav);
      turn = d.reduce((a, b) => a + b, 0) / 2;
    }
    history.push({date: src.dates[t], nav});
    turnover.push(turn);
  }
  const hold = mean.at(-1).flatMap((v, j) => Math.abs(v) > 1e-9 ? [[src.symbols[j].symbol, v]] : []);
  return {metrics: C.stats(history, turnover), hold, signalDate: src.dates[sig]};
}

const a1 = structuredClone(config);
for (const r of a1.rules) if (['gfsi', 'triangle'].includes(r.id)) r.value = 3;
const run = (src, c) => C.run(src, {...c, end});
const cfg = C.validate({...config, end}, src0), qqq = C.validate({...config, asset: 'QQQ', end}, src0);
const own = [targets(src0, cfg)], sets = members.map(m => withSignals(src0, m)), T = sets.map(s => targets(s, cfg));
const Q = sets.map((s, i) => i % 2 ? targets(s, qqq) : T[i]);
await writeFile(`${WORK}/opt_site_out.json`, JSON.stringify({
  base: run(src0, config).metrics,
  a1: run(src0, a1).metrics,
  members: sets.map(s => run(s, config).metrics),
  base75: average(src0, cfg, own, {band: 0.1875, scale: 0.75}),
  base50: average(src0, cfg, own, {band: 0.125, scale: 0.5}),
  P: average(src0, cfg, T, {band: 0.10, scale: 1}),
  P75: average(src0, cfg, T, {band: 0.10, scale: 0.75}),
  P50: average(src0, cfg, T, {band: 0.10, scale: 0.5}),
  'b3+P75': average(src0, cfg, Q, {band: 0.10, scale: 0.75}),
}));
