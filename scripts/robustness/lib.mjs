// 鲁棒性检验的共用部分：载入回测引擎（可替换引擎内部常数）、构造输入、统计、随机数。
// 引擎常数的替换靠精确文本匹配；引擎改写后匹配不上会直接报错，不会悄悄跑错。
import {readFileSync} from 'node:fs';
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
  };
  const key = panelPath ?? '';
  if (!panels.has(key)) panels.set(key, panelPath ? JSON.parse(readFileSync(panelPath, 'utf8')) : read('public/custom-inputs.json'));
  return {...inputs, panel: panels.get(key)};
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

const engineCache = new Map();
// 载入一份独立的引擎；knobs 覆盖引擎内部写死的常数（动量回看、熊市闸门窗口等）。
export function loadEngine(knobs = {}) {
  const k = {...ENGINE_DEFAULTS, ...knobs,
    mom: {...ENGINE_DEFAULTS.mom, ...knobs.mom}, cap: {...ENGINE_DEFAULTS.cap, ...knobs.cap}, bb: {...ENGINE_DEFAULTS.bb, ...knobs.bb}};
  const key = JSON.stringify(k);
  if (engineCache.has(key)) return engineCache.get(key);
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
  const C = evaluate(s).CustomBacktest;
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

// 执行延迟用的引擎（引擎常数保持默认）：第 t 天按 t−lag(t) 天的目标成交，lag 默认 1（即原引擎）。
// 用法：const E = loadDelayEngine(); E.setLag(t => 2); run(E.C, cfg)。
let delayEngine;
export function loadDelayEngine() {
  if (delayEngine) return delayEngine;
  let s = SRC;
  s = replaceOnce(s, `const target=targets[targetIndex(t-1)],date=data.dates[t];`,
    `const L=globalThis.LAG?globalThis.LAG(t):1;const target=targets[targetIndex(Math.max(0,t-L))],date=data.dates[t];`);
  // "是否新进入抄底仓位"拿前一天实际用到的目标比较（延迟时不再是 t−2 的目标）
  s = replaceOnce(s, `const previousTarget=targets[targetIndex(Math.max(0,t-2))];`,
    `const previousTarget=t>start&&globalThis.PREV?globalThis.PREV:targets[targetIndex(Math.max(0,t-1-(globalThis.LAG?globalThis.LAG(t-1):1)))];globalThis.PREV=target;`);
  const ctx = evaluate(s);
  delayEngine = {C: ctx.CustomBacktest, setLag(f) { ctx.LAG = f; ctx.PREV = undefined; }};
  return delayEngine;
}

// inputs：历史信号面板的路径（字符串），或 {panel, gfsi}（gfsi 为另一份 GFSI 信号文件的路径，如上游改动后的候选）。
const gfsiFiles = new Map();
function gfsiFile(path) { if (!gfsiFiles.has(path)) gfsiFiles.set(path, JSON.parse(readFileSync(path, 'utf8'))); return gfsiFiles.get(path); }
export function run(C, cfg, overrides = {}, inputs) {
  const panelPath = typeof inputs === 'object' && inputs ? inputs.panel : inputs;
  const gfsi = typeof inputs === 'object' && inputs?.gfsi ? {gfsi: gfsiFile(inputs.gfsi)} : {};
  const I = {...frozenInputs(panelPath), ...gfsi, ...overrides};
  const data = C.extendInputs(I.panel, null, I.rates, I.vix, cfg, I.gfsi, I.bb, I.rz);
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

export function rng(seed) { // mulberry32
  let a = seed >>> 0;
  return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}

export const median = xs => { const s = [...xs].sort((a, b) => a - b), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
export const pct = (x, d = 1) => `${(x * 100).toFixed(d)}%`;
