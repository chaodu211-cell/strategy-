// 预注册.md 的标准 2（R）、3（时点），以及只报告的几项。S1 用 scripts/robustness/check.mjs 另跑。
//   node docs/蓝点封顶后比较/检验.mjs <设置_12.json> <B1.json>
import {readFileSync, writeFileSync} from 'node:fs';
import {loadEngine, run, summary, clone, readSettings, frozenInputs} from '../../scripts/robustness/lib.mjs';

const [settingsPath, b1Path] = process.argv.slice(2);
const OUT = new URL('./', import.meta.url), pct = x => (x * 100).toFixed(1);
const C = loadEngine({}), CAL = frozenInputs().panel.dates, POS = new Map(CAL.map((d, i) => [d, i]));
const SIGNALS = {inputs: frozenInputs().gfsi, B1: JSON.parse(readFileSync(b1Path, 'utf8'))};
const s12 = readSettings(settingsPath), tracked = JSON.parse(readFileSync(new URL('../../tracking/config.json', import.meta.url))).custom;
const withSwitch = (cfg, on) => ({...clone(cfg), blueCappedCompareEnabled: on});
const gfsiRule = c => c.rules.find(r => r.id === 'gfsi');
const move = (g, k, only) => ({...g, events: Object.fromEntries(Object.keys(g.events).map(d =>
  [POS.has(d) && (!only || d.startsWith(only)) ? CAL[Math.min(CAL.length - 1, Math.max(0, POS.get(d) + k))] : d, true]))});

const rows = [['signals', 'switch', 'cagr', 'mdd', 'sharpe', 'reduction_days', 'worst_mdd_all_shifted', 'all_at', 'worst_mdd_2011_shifted', 'at_2011', 'blue_takeover_days']];
const verdict = [];
for (const [sig, g] of Object.entries(SIGNALS)) {
  const res = {};
  for (const on of [false, true]) {
    const cfg = withSwitch(s12, on), r = run(C, cfg, {gfsi: g}), P = r.details.points;
    const none = clone(cfg); gfsiRule(none).action = 'ignore';
    const base = run(C, none, {gfsi: g}).details.points;
    const red = Object.keys(P).filter(d => P[d].targetExposure < base[d].targetExposure - 1e-9);
    const worst = only => { let w = [0, 0]; for (const k of [-3, -2, -1, 1, 2, 3]) { const x = run(C, cfg, {gfsi: move(g, k, only)}).metrics.mdd; if (x < w[0]) w = [x, k]; } return w; };
    const wa = worst(null), w11 = worst('2011');
    res[on] = {r, P, red, wa, w11};
    rows.push([sig, on ? 'on' : 'off', pct(r.metrics.cagr), pct(r.metrics.mdd), r.metrics.sharpe.toFixed(3), red.length, pct(wa[0]), wa[1], pct(w11[0]), w11[1], '']);
  }
  const takeover = Object.keys(res[true].P).filter(d => res[true].P[d].blueComparison?.selected && !res[false].P[d].blueComparison?.selected);
  rows.at(-1)[10] = `${takeover.length} (${takeover[0]}..${takeover.at(-1)})`;
  const tol = 5e-4;
  verdict.push([sig, 'R', res[true].red.length <= res[false].red.length, `${res[false].red.length} -> ${res[true].red.length}`]);
  verdict.push([sig, '时点·全部', res[true].wa[0] >= res[false].wa[0] - tol, `${pct(res[false].wa[0])} -> ${pct(res[true].wa[0])}`]);
  verdict.push([sig, '时点·2011', res[true].w11[0] >= res[false].w11[0] - tol, `${pct(res[false].w11[0])} -> ${pct(res[true].w11[0])}`]);
}
// 只报告：跟踪配置；设置_12 的 GFSI 天数扫描
const info = [['what', 'signals', 'switch', 'days', 'cagr', 'mdd']];
for (const on of [false, true]) {
  const m = run(C, withSwitch(tracked, on)).metrics; info.push(['tracked', 'inputs', on ? 'on' : 'off', '', pct(m.cagr), pct(m.mdd)]);
}
for (const [sig, g] of Object.entries(SIGNALS)) for (const n of [40, 43, 46, 50, 53, 56, 58, 60, 63, 64]) for (const on of [false, true]) {
  const c = withSwitch(s12, on); gfsiRule(c).days = n;
  const s = summary(run(C, c, {gfsi: g}), '2016-10-21').full; info.push(['days', sig, on ? 'on' : 'off', n, pct(s.cagr), pct(s.mdd)]);
}
const csv = r => r.map(x => x.join(',')).join('\n') + '\n';
writeFileSync(new URL('检验.csv', OUT), csv(rows));
writeFileSync(new URL('判定.csv', OUT), csv([['signals', 'criterion', 'pass', 'off -> on'], ...verdict]));
writeFileSync(new URL('只报告.csv', OUT), csv(info));
console.table(rows.slice(1)); console.table(verdict); console.table(info.slice(1));
