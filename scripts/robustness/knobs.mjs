// 参与检验的 34 个参数。顺序固定：联合扰动按这个顺序抽随机数，改顺序会改变抽样结果。
// late: 后来加的参数另用一串随机数，前面参数的抽样不变（true = 第 1 串，2 = 第 2 串）。
// kind: 'cfg' 改设置文件里的值；'engine' 改引擎内部写死的常数（网站上不能调）。
// int: 整数参数；min/max: 扰动后的截断范围。
import {rule, ENGINE_DEFAULTS, rng} from './lib.mjs';

const R = (id, path, label, o = {}) => ({
  kind: 'cfg', id: `${id}.${path.join('.')}`, label, ...o,
  get: c => { const r = rule(c, id); if (!r || r.action === 'ignore') return undefined; return path.reduce((x, k) => x?.[k], r); },
  set: (c, v) => { let x = rule(c, id); for (const k of path.slice(0, -1)) x = x[k]; x[path.at(-1)] = v; },
});
const T = (key, label, o = {}) => ({kind: 'cfg', id: key, label, ...o, get: c => c[key], set: (c, v) => { c[key] = v; }});
const E = (path, label, o = {}) => ({
  kind: 'engine', id: `engine.${path.join('.')}`, label, ...o,
  get: () => path.reduce((x, k) => x[k], ENGINE_DEFAULTS),
  set: (k, v) => { let x = k; for (const p of path.slice(0, -1)) x = x[p] ??= {}; x[path.at(-1)] = v; },
});

export const KNOBS = [
  T('baseExposure', '常态底层倍数', {max: 3, min: 0}),
  T('band', '再平衡带', {max: 0.25, min: 0}),
  R('red', ['days'], '红点空仓天数', {int: true}),
  R('red_ad', ['days'], '红点(AD)空仓天数', {int: true}),
  R('blue', ['value'], '蓝点抄底倍数'),
  R('blue', ['steps'], '蓝点分批次数', {int: true, min: 1}),
  R('yellow', ['unlock', 'tdcThreshold'], '黄点TDC解锁阈值'),
  R('yellow', ['unlock', 'repairPct'], '黄点价格修复%'),
  R('ccc_top', ['value'], 'CCC见顶仓位', {max: 1, min: 0}),
  R('ccc_top', ['days'], 'CCC见顶天数', {int: true}),
  R('ccc_stress', ['value'], 'CCC压力仓位'),
  R('ccc_above', ['value'], 'CCC高于线仓位', {max: 1, min: 0}),
  R('triangle', ['value'], 'vix反转倍数'),
  R('triangle', ['days'], 'vix反转天数', {int: true}),
  R('gfsi', ['value'], 'GFSI倍数'),
  R('gfsi', ['days'], 'GFSI天数', {int: true}),
  E(['mom', 'onBp'], '长债过滤开启bp', {int: true, also: (k, v, raw = v) => { k.mom.offBp = Math.round(raw * 0.8); }}),
  E(['mom', 'lookback'], '动量回看', {int: true}),
  E(['mom', 'skip'], '动量跳过', {int: true}),
  E(['mom', 'wShort'], '相对走弱短窗', {int: true}),
  E(['mom', 'wLong'], '相对走弱长窗', {int: true}),
  E(['mom', 'bondLookback'], '长债回看', {int: true}),
  E(['cap', 'rb'], '压力封顶风险预算'),
  E(['cap', 'w'], '压力封顶波动窗口', {int: true, min: 3}),
  E(['cap', 'maxe'], '压力封顶最大倍数'),
  E(['qw'], 'QQQ短均线窗口', {int: true, min: 3}),
  E(['bb', 'long'], 'BB长均线', {int: true}),
  E(['bb', 'short'], 'BB短均线', {int: true, min: 2}),
  E(['bb', 'slope'], 'BB斜率天数', {int: true, min: 1}),
  E(['rz'], '盈利修正零点天数', {int: true}),
  E(['ens'], '熊市闸门窗口缩放'),
  R('gfsi_top', ['days'], 'GFSI顶天数', {int: true, min: 1, late: true}),
  R('rev_accel', ['value'], '加速灯倍数', {late: true}),
  R('season', ['value'], '财报季灯做空倍数', {late: 2}),
  R('season_hurt', ['value'], '受伤做空倍数', {late: 3}),
];

// 把一组取值写进设置与引擎常数。values: {knobId: value}
export function applyValues(cfg, values) {
  const engine = {};
  for (const k of KNOBS) {
    if (!(k.id in values)) continue;
    const v = values[k.id];
    if (k.kind === 'cfg') { if (k.get(cfg) !== undefined) k.set(cfg, v); }
    else { k.set(engine, v); k.also?.(engine, v, values[`${k.id}#raw`]); }
  }
  return engine;
}

export function baseValue(cfg, k) { return k.get(cfg); }

// 细扫网格：基准值 ±width。整数步长 = max(1, round(基准×2.5%))；小数按 2.5% 一步。
// 先铺 ±50% 的网格再截取，所以不管 width 取多少，落在范围内的点都一样。
export function grid(k, base, width = 0.2) {
  const out = new Set();
  if (k.int) {
    const step = Math.max(1, Math.round(base * 0.025));
    for (let v = Math.round(base * 0.5); v <= Math.round(base * 1.5); v += step) out.add(v);
    out.add(base);
  } else {
    for (let i = -20; i <= 20; i++) out.add(+(base * (1 + i * 0.025)).toFixed(6));
  }
  return [...out].filter(v => Math.abs(v - base) <= Math.abs(base) * width + 1e-9 && (k.min === undefined || v >= k.min) && (k.max === undefined || v <= k.max)).sort((a, b) => a - b);
}

// 联合扰动的取值：所有参数同时在现值 ±width 内均匀随机取值，n 组。
// cur：每个参数的当前值；base：其他要保留的取值（如候选的引擎常数）。每个参数都消耗一个随机数，缺规则时抽样也不错位。
export function jointDraws(cur, base, n, seed, width) {
  const streams = [rng(seed), rng(seed + 1), rng(seed + 2), rng(seed + 3)], draws = [];
  for (let d = 0; d < n; d++) {
    const vals = {...base};
    for (const k of KNOBS) {
      const b = cur[k.id], u = streams[Number(k.late ?? 0)]();
      if (b === undefined) continue;
      const raw = b * (1 - width) + 2 * width * b * u;
      let x = k.int ? Math.round(raw) : raw;
      if (k.min !== undefined) x = Math.max(k.min, x);
      if (k.max !== undefined) x = Math.min(k.max, x);
      vals[k.id] = x; vals[`${k.id}#raw`] = raw;
    }
    draws.push(vals);
  }
  return draws;
}
