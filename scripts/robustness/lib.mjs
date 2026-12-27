// 鲁棒性检验的共用部分：载入回测引擎（可替换引擎内部常数）、构造输入、统计、随机数。
// 引擎常数的替换靠精确文本匹配；引擎改写后匹配不上会直接报错，不会悄悄跑错。
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import vm from 'node:vm';

const ROOT = new URL('../../', import.meta.url);
const read = f => JSON.parse(readFileSync(new URL(f, ROOT), 'utf8'));
const SRC = readFileSync(new URL('public/custom-backtest.js', ROOT), 'utf8');

let inputs;
const panels = new Map();
// 历史信号输入；panelPath 不给时用 public/custom-inputs.json（可传旧版输入做跨版本对比）。
export function frozenInputs(panelPath) {
  inputs ??= {
    rates: read('public/dgs30.json'), vix: read('public/vix-term-release.json'),
    gfsi: read('public/gfsi-signals.json'), bb: read('public/bb-oas.json'), rz: read('public/revision-zero.json'),
    breadth: read('public/breadth-signals.json'), river: read('public/river-signals.json'),
  };
  const key = panelPath ?? '';
  if (!panels.has(key)) panels.set(key, panelPath ? JSON.parse(readFileSync(panelPath, 'utf8')) : read('public/custom-inputs.json'));
  return {...inputs, panel: panels.get(key)};
}

// 一次检验结果由什么决定：引擎、检验脚本、全部输入文件的内容，加上 extra（设置、抽样参数等）。有一样变了，指纹就变。
export function fingerprint(inputs, extra) {
  const h = createHash('sha256'), add = x => { h.update(String(x.length)); h.update(':'); h.update(x); };
  for (const f of ['public/custom-backtest.js', 'scripts/robustness/lib.mjs', 'scripts/robustness/knobs.mjs', 'scripts/robustness/worker.mjs', 'scripts/robustness/check.mjs',
    'public/dgs30.json', 'public/vix-term-release.json', 'public/bb-oas.json', 'public/revision-zero.json', 'public/breadth-signals.json', 'public/river-signals.json']) add(readFileSync(new URL(f, ROOT)));
  add(readFileSync(inputs?.panel ?? new URL('public/custom-inputs.json', ROOT)));
  add(readFileSync(inputs?.gfsi ?? new URL('public/gfsi-signals.json', ROOT)));
  add(process.version); add(JSON.stringify(extra));
  return h.digest('hex');
}

// 读网站导出的设置文件（{config:{...}} 或直接是 config）。
export function readSettings(path) {
  const x = JSON.parse(readFileSync(path, 'utf8'));
  return structuredClone(x.config ?? x);
}

export const clone = x => structuredClone(x);
export const rule = (cfg, id) => cfg.rules.find(r => r.id === id);

export const ENGINE_DEFAULTS = Object.freeze({
  mom: {lookback: 126, skip: 21, wShort: 21, wLong: 63, bondLag: 1, bondLookback: 126, onBp: 50, offBp: 40},
  ens: 1, cap: {rb: 0.5, maxe: 3, w: 10}, qw: 10, bb: {short: 10, long: 200, slope: 3}, rz: 63, fr: 0.05,
});

function replaceOnce(src, from, to) {
  const n = src.split(from).length - 1;
  if (n !== 1) throw new Error(`引擎文本匹配 ${n} 次（应为 1 次），引擎可能已改写：${from.slice(0, 80)}`);
  return src.replace(from, () => to);
}

// 按 knobs 替换引擎内部写死的常数（动量回看、熊市闸门窗口等）后的源码。
function patchedSource(knobs = {}) {
  const k = {...ENGINE_DEFAULTS, ...knobs,
    mom: {...ENGINE_DEFAULTS.mom, ...knobs.mom}, cap: {...ENGINE_DEFAULTS.cap, ...knobs.cap}, bb: {...ENGINE_DEFAULTS.bb, ...knobs.bb}};
  let s = SRC;
  const m = k.mom;
  s = replaceOnce(s, `lookback:126,skip:21,frequency:'monthly',buffer:0,
    weakness:{short:21,long:63,frequency:'weekly'},
    longBond:{series:'DGS30',lag:1,lookback:126,onBp:50,offBelowBp:40}`,
  `lookback:${m.lookback},skip:${m.skip},frequency:'monthly',buffer:0,
    weakness:{short:${m.wShort},long:${m.wLong},frequency:'weekly'},
    longBond:{series:'DGS30',lag:${m.bondLag},lookback:${m.bondLookback},onBp:${m.onBp},offBelowBp:${m.offBp}}`);
  const sc = a => JSON.stringify(a.map(x => Math.max(1, Math.round(x * k.ens))));
  s = replaceOnce(s, `const ENSEMBLE=Object.freeze({trend:Object.freeze([150,200,250]),slope:Object.freeze([10,21,42]),ma:Object.freeze([150,200,250]),months:Object.freeze([8,10,12]),momentum:Object.freeze([9,12,15])});`,
    `const ENSEMBLE=Object.freeze({trend:Object.freeze(${sc([150, 200, 250])}),slope:Object.freeze(${sc([10, 21, 42])}),ma:Object.freeze(${sc([150, 200, 250])}),months:Object.freeze(${sc([8, 10, 12])}),momentum:Object.freeze(${sc([9, 12, 15])})});`);
  const W = k.cap.w;
  s = replaceOnce(s, `data.returns.slice(Math.max(0,t-9),t+1)`, `data.returns.slice(Math.max(0,t-${W - 1}),t+1)`);
  s = replaceOnce(s, `sample.length===10&&`, `sample.length===${W}&&`);
  s = replaceOnce(s, `sum(sample)/10:0`, `sum(sample)/${W}:0`);
  s = replaceOnce(s, `sum(sample.map(v=>(v-mean)**2))/9)`, `sum(sample.map(v=>(v-mean)**2))/${W - 1})`);
  s = replaceOnce(s, `Math.min(3,volatility===0?Infinity:.5/volatility)`, `Math.min(${k.cap.maxe},volatility===0?Infinity:${k.cap.rb}/volatility)`);
  const Q = k.qw;
  s = replaceOnce(s, `if(index<0||t<9)return null;`, `if(index<0||t<${Q - 1})return null;`);
  s = replaceOnce(s, `for(let i=t-8;i<=t;i++){`, `for(let i=t-${Q - 2};i<=t;i++){`);
  s = replaceOnce(s, `return level>total/10;`, `return level>total/${Q};`);
  s = replaceOnce(s, `const short=values.map((_,t)=>mean(t,10));`, `const short=values.map((_,t)=>mean(t,${k.bb.short}));`);
  s = replaceOnce(s, `const ma200=mean(t,200),ma10=short[t],prior=short[t-3];`, `const ma200=mean(t,${k.bb.long}),ma10=short[t],prior=short[t-${k.bb.slope}];`);
  // 回看投票的 5 个窗口随动量回看一起缩放（默认 126 时不变）
  s = replaceOnce(s, `const MOMENTUM_VOTE_LOOKBACKS=Object.freeze([105,116,126,137,147]);`,
    `const MOMENTUM_VOTE_LOOKBACKS=Object.freeze(${JSON.stringify([105, 116, 126, 137, 147].map(x => Math.max(1, Math.round(x * m.lookback / 126))))});`);
  s = replaceOnce(s, `const REVISION_ZERO_DAYS=63;`, `const REVISION_ZERO_DAYS=${k.rz};`);
  s = replaceOnce(s, `const FINANCING_RATE=.05;`, `const FINANCING_RATE=${k.fr};`);
  return s;
}

const engineCache = new Map();
// 载入一份独立的引擎；knobs 覆盖引擎常数。
export function loadEngine(knobs = {}) {
  const key = JSON.stringify(knobs);
  if (engineCache.has(key)) return engineCache.get(key);
  const C = evaluate(patchedSource(knobs)).CustomBacktest;
  if (engineCache.size > 64) engineCache.clear();
  engineCache.set(key, C);
  return C;
}

function evaluate(s) {
  const ctx = {console, Date, Math, JSON, Number, Object, Array, Set, Map, WeakMap, Float64Array, Int8Array, Error, String, Boolean, isFinite, RegExp, Infinity, NaN, Symbol};
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(s, ctx);
  return ctx;
}

// 执行延迟用的引擎（knobs 同 loadEngine）：第 t 天按 t−lag(t) 天的目标成交，lag 默认 1（即原引擎）。
// 用法：const E = loadDelayEngine(); E.setLag(t => 2); run(E.C, cfg)。
const delayEngines = new Map();
export function loadDelayEngine(knobs = {}) {
  const key = JSON.stringify(knobs);
  if (delayEngines.has(key)) return delayEngines.get(key);
  let s = patchedSource(knobs);
  s = replaceOnce(s, `const target=targets[targetIndex(t-1)],date=data.dates[t];`,
    `const L=globalThis.LAG?globalThis.LAG(t):1;const target=targets[targetIndex(Math.max(0,t-L))],date=data.dates[t];`);
  // "是否新进入抄底仓位"拿前一天实际用到的目标比较（延迟时不再是 t−2 的目标）
  s = replaceOnce(s, `const previousTarget=targets[targetIndex(Math.max(0,t-2))];`,
    `const previousTarget=t>start&&globalThis.PREV?globalThis.PREV:targets[targetIndex(Math.max(0,t-1-(globalThis.LAG?globalThis.LAG(t-1):1)))];globalThis.PREV=target;`);
  const ctx = evaluate(s);
  const engine = {C: ctx.CustomBacktest, setLag(f) { ctx.LAG = f; ctx.PREV = undefined; }};
  delayEngines.set(key, engine);
  return engine;
}

// inputs：历史信号面板的路径（字符串），或 {panel, gfsi}（gfsi 为另一份 GFSI 信号文件的路径，如上游改动后的候选）。
const gfsiFiles = new Map();
function gfsiFile(path) { if (!gfsiFiles.has(path)) gfsiFiles.set(path, JSON.parse(readFileSync(path, 'utf8'))); return gfsiFiles.get(path); }
// transform(data, cfg)：回测前改写输入（错位对照平移信号、改成本）。
export function run(C, cfg, overrides = {}, inputs, transform) {
  const panelPath = typeof inputs === 'object' && inputs ? inputs.panel : inputs;
  const gfsi = typeof inputs === 'object' && inputs?.gfsi ? {gfsi: gfsiFile(inputs.gfsi)} : {};
  const I = {...frozenInputs(panelPath), ...gfsi, ...overrides};
  let data = C.extendInputs(I.panel, null, I.rates, I.vix, cfg, I.gfsi, I.bb, I.rz, I.breadth, I.river);
  if (transform) data = transform(data, cfg);
  return C.run(data, {...cfg, end: cfg.end ?? data.meta.end});
}

// 与引擎 stats() 同口径的区间指标。
export function sliceStats(hist, from, to) {
  const h = hist.filter(p => p.date >= from && p.date <= to);
  const years = (Date.parse(h.at(-1).date) - Date.parse(h[0].date)) / 86400000 / 365.25;
  const r = h.slice(1).map((p, i) => p.nav / h[i].nav - 1);
  const mean = r.reduce((s, x) => s + x, 0) / r.length;
  const vol = Math.sqrt(r.reduce((s, x) => s + (x - mean) ** 2, 0) / (r.length - 1)) * Math.sqrt(252);
  let peak = h[0].nav, mdd = 0, pk = h[0].date, from_ = pk, to_ = pk;
  for (const p of h) {
    if (p.nav > peak) { peak = p.nav; pk = p.date; }
    const d = p.nav / peak - 1;
    if (d < mdd) { mdd = d; from_ = pk; to_ = p.date; }
  }
  return {cagr: (h.at(-1).nav / h[0].nav) ** (1 / years) - 1, mdd, sharpe: mean * 252 / vol, mddWindow: [from_, to_]};
}

// 全样本与前后两半；split 默认取样本中点。
export function summary(res, split) {
  const H = res.history, start = H[0].date, end = H.at(-1).date;
  split ??= new Date((Date.parse(start) + Date.parse(end)) / 2).toISOString().slice(0, 10);
  return {full: sliceStats(H, start, end), A: sliceStats(H, start, split), B: sliceStats(H, split, end), split};
}

// 把每天的仓位整体乘 s、其余放 BIL（s > 1 按 BIL 利率借），重算年化和最大回撤。返回 [[年化, 回撤], …]，与 scales 同序。
let bilCache;
function bilReturns(panelPath = '') {
  if (bilCache?.key !== panelPath) {
    const p = frozenInputs(panelPath || undefined).panel, j = p.symbols.findIndex(s => s.symbol === 'BIL');
    bilCache = {key: panelPath, ret: new Map(p.dates.map((d, t) => [d, p.returns[t][j] ?? 0]))};
  }
  return bilCache.ret;
}
export function scaledStats(hist, scales, panelPath) {
  const bil = bilReturns(panelPath), years = (Date.parse(hist.at(-1).date) - Date.parse(hist[0].date)) / 864e5 / 365.25;
  return scales.map(s => {
    let nav = 1, peak = 1, mdd = 0;
    for (let t = 1; t < hist.length; t++) {
      nav *= 1 + s * (hist[t].nav / hist[t - 1].nav - 1) + (1 - s) * bil.get(hist[t].date);
      if (nav > peak) peak = nav;
      if (nav / peak - 1 < mdd) mdd = nav / peak - 1;
    }
    return [nav ** (1 / years) - 1, mdd];
  });
}

export function quantile(xs, q) {
  const s = [...xs].sort((a, b) => a - b), x = (s.length - 1) * q, i = Math.floor(x);
  return s[i] + (x - i) * ((s[i + 1] ?? s[i]) - s[i]);
}

// 同风险比较。base、cand：每次扰动的 scaledStats，两边用同一组 scales（递增，含 1）。
// 把候选缩放到「最差 5% 的回撤」和基准一样深，再比年化中位数。gain：多出的年化；scale：候选要乘的倍数。
// 缩到范围下限仍比基准深时 gain 为 null（算不过）；放到上限仍更浅时就按上限算（偏保守）。
export function sameRisk(base, cand, scales) {
  const one = scales.indexOf(1), col = (rows, i, k) => rows.map(r => r[i][k]);
  const risk = quantile(col(base, one, 1), 0.05), cagr0 = median(col(base, one, 0));
  const pts = scales.map((s, i) => ({s, risk: quantile(col(cand, i, 1), 0.05), cagr: median(col(cand, i, 0))}));
  const out = p => ({risk, base: cagr0, cagr: p.cagr, gain: p.cagr - cagr0, scale: p.s});
  if (pts[0].risk < risk) return {risk, base: cagr0, cagr: null, gain: null, scale: null};
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    if (b.risk > risk) continue;
    const w = a.risk === b.risk ? 0 : (a.risk - risk) / (a.risk - b.risk);
    return out({s: a.s + w * (b.s - a.s), cagr: a.cagr + w * (b.cagr - a.cagr)});
  }
  return out(pts.at(-1));
}

// ---------- 错位对照 ----------
// 信号掩码第 0–8 位；其余是事件序列和两个开关用到的逐日状态。
const MASK = ['red', 'red_ad', 'blue', 'blue_soft', 'yellow', 'ccc_top', 'ccc_bot', 'ccc_stress', 'ccc_above'];
// 每个事件规则用哪份序列里的哪几张表。GFSI 的底和顶在同一份里，各移各的。
const EVENTS = {triangle: ['vixTermRelease', 'events'], gfsi: ['gfsiSignals', 'events', 'restarts'], breadth: ['breadthSignals', 'events'], gfsi_top: ['gfsiSignals', 'tops']};
const SWITCH_SIGNAL = {revisionZeroGateReleaseEnabled: 'rz', cccStressBbReleaseEnabled: 'bbFalling', cccAboveBbConfirmEnabled: 'bbConfirmed'};
// 候选比基准新启用了哪些有日期可错开的信号。
export function newSignals(base, cand) {
  const on = (cfg, id) => { const r = rule(cfg, id); return !!r && r.action !== 'ignore'; };
  return [...[...MASK, ...Object.keys(EVENTS)].filter(id => on(cand, id) && !on(base, id)),
    ...['rev_accel', 'season', 'season_hurt'].filter(id => on(cand, id) && !on(base, id)),
    ...Object.keys(SWITCH_SIGNAL).filter(k => cand[k] === true && base[k] !== true).map(k => SWITCH_SIGNAL[k])];
}
// 在回测区间内把这些信号整体循环平移 shift 天，其余信号不动。
export function shiftSignals(keys, shift) {
  const bits = keys.reduce((m, k) => MASK.includes(k) ? m | 1 << MASK.indexOf(k) : m, 0);
  return (data, cfg) => {
    const end = cfg.end ?? data.meta.end, a = data.dates.findIndex(d => d >= cfg.start), b = data.dates.findLastIndex(d => d <= end), n = b - a + 1;
    const from = t => t < a || t > b ? t : a + ((t - a - shift) % n + n) % n;  // 平移后第 t 天用原来哪一天
    const dayOf = new Map(data.dates.map((d, i) => [d, i]));
    const move = o => o && Object.fromEntries(Object.entries(o).map(([d, v]) => {
      const i = dayOf.get(d);
      return [i === undefined || i < a || i > b ? d : data.dates[a + (i - a + shift) % n], v];
    }));
    const set = x => {
      const y = {...x};
      if (bits) y.signals = x.signals.map((v, t) => (v ?? 0) & ~bits | (x.signals[from(t)] ?? 0) & bits);
      for (const [k, [f, ...lists]] of Object.entries(EVENTS)) if (keys.includes(k) && y[f]) y[f] = {...y[f], ...Object.fromEntries(lists.filter(l => y[f][l]).map(l => [l, move(y[f][l])]))};
      return y;
    };
    const out = set(data);
    if (data.ensembleMembers) out.ensembleMembers = data.ensembleMembers.map(set);
    if (keys.includes('rz')) out.revisionZeroWindows = data.revisionZeroWindows.map((_, t) => data.revisionZeroWindows[from(t)]);
    if (keys.includes('rev_accel')) out.revisionAccel = data.revisionAccel.map((_, t) => data.revisionAccel[from(t)]);
    // 财报季灯和受伤做空看同一盏灯；两条都开着时一起错开。
    if (keys.includes('season') || keys.includes('season_hurt')) out.season = data.season.map((_, t) => data.season[from(t)]);
    if (keys.includes('bbFalling') || keys.includes('bbConfirmed')) out.bbReadings = data.bbReadings.map((x, t) => ({...x,
      ...(keys.includes('bbFalling') ? {falling: data.bbReadings[from(t)].falling} : {}), ...(keys.includes('bbConfirmed') ? {confirmed: data.bbReadings[from(t)].confirmed} : {})}));
    return out;
  };
}

// ---------- 按事件 ----------
export const sum = a => { let s = 0; for (const x of a) s += x; return s; };
export const mean = a => sum(a) / a.length;
export const sd = a => { const m = mean(a); let s = 0; for (const x of a) s += (x - m) ** 2; return Math.sqrt(s / (a.length - 1)); };
export const logReturns = nav => nav.slice(1).map((v, i) => Math.log(v / nav[i]));
export function pack(res) {
  const H = res.history, P = res.details.points;
  return {nav: H.map(p => p.nav), dates: H.map(p => p.date), tex: H.map(p => P[p.date].targetExposure),
    hold: H.map(p => P[p.date].targetHoldings.map(x => x[0]).sort().join('+')), win: H.map(p => P[p.date].winningRule), m: res.metrics, bm: res.benchmarkMetrics};
}
// a 比 b 多出的对数收益，按目标不同的日子切成事件（间隔 ≤ 5 个交易日合并）。
export function episodes(a, b) {
  const la = logReturns(a.nav), lb = logReturns(b.nav), d = la.map((x, i) => x - lb[i]), T = a.dates.length, tot = sum(d);
  const idx = []; for (let t = 0; t < T - 1; t++) if (Math.abs(a.tex[t] - b.tex[t]) > 0.05 || a.hold[t] !== b.hold[t]) idx.push(t);
  const eps = []; for (const t of idx) { if (eps.length && t - eps.at(-1).at(-1) <= 6) eps.at(-1).push(t); else eps.push([t]); }
  const list = eps.map(e => { const i = e[0], j = Math.min(e.at(-1) + 2, T - 1); return {from: a.dates[i + 1], to: a.dates[j], c: sum(d.slice(i, j))}; });
  const cs = list.map(e => e.c), sorted = [...cs].sort((x, y) => tot >= 0 ? y - x : x - y);
  return {list, cs, tot, n: cs.length, pos: cs.filter(x => x > 0).length, t: cs.length > 2 ? mean(cs) / sd(cs) * Math.sqrt(cs.length) : NaN,
    drop1: sum(cs) - (sorted[0] ?? 0), drop3: sum(cs) - sum(sorted.slice(0, 3)), top: [...list].sort((x, y) => Math.abs(y.c) - Math.abs(x.c)).slice(0, 3)};
}

// 晚一天成交、成本翻倍（成本倍数上限 5，引擎的限制）。
export function stressed(cfg, engine = {}, inputs) {
  const E = loadDelayEngine(engine); E.setLag(() => 2);
  return run(E.C, {...cfg, costMultiplier: Math.min(5, (cfg.costMultiplier ?? 1) * 2)}, {}, inputs).metrics;
}

export function rng(seed) { // mulberry32
  let a = seed >>> 0;
  return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

export const median = xs => { const s = [...xs].sort((a, b) => a - b), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
export const pct = (x, d = 1) => `${(x * 100).toFixed(d)}%`;
