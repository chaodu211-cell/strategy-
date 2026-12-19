// 顶部确认（红点 / 空心红点 / 宽度背离 先减仓、确认后清仓）的研究。只研究：引擎、登记版本、跟踪配置都不改。
//   node docs/顶部确认/检验.mjs [best-weights 目录，默认 ../best-weights]
// 需要先有 public/custom-inputs.json（node scripts/build-pages.mjs --restore-only）。
// best-weights 只读两份文件：data_alt.json（VIX 收盘，研究用）与 vix_term_history.csv（S41 倒挂起点）。
import {readFileSync, writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import vm from 'node:vm';
import {frozenInputs, summary} from '../../scripts/robustness/lib.mjs';

const ROOT = new URL('../../', import.meta.url), OUT = new URL('./', import.meta.url);
const BEST = resolve(process.argv[2] ?? new URL('../best-weights', ROOT).pathname);
const json = p => JSON.parse(readFileSync(p, 'utf8'));
const pct = x => (x * 100).toFixed(1) + '%';

// ---------- 引擎副本：在内存里加一条事件规则 top_confirm（读 data.topConfirmSignals.events），线上引擎不动 ----------
function patch(src, from, to) {
  if (src.split(from).length !== 2) throw new Error('引擎文本匹配不上，引擎可能已改写：' + from.slice(0, 60));
  return src.replace(from, () => to);
}
let src = readFileSync(new URL('public/custom-backtest.js', ROOT), 'utf8');
src = patch(src, `    {id:'breadth',label:'宽度背离',group:'最优拟合',days:30,priority:99,action:'ignore',value:1},`,
  `    {id:'breadth',label:'宽度背离',group:'最优拟合',days:30,priority:99,action:'ignore',value:1},
    {id:'top_confirm',label:'顶部确认',group:'最优拟合',days:30,priority:96,action:'ignore',value:0},`);
src = patch(src, `const isEventRule=id=>isBottomRule(id)||id===BREADTH.id;`, `const isEventRule=id=>isBottomRule(id)||id===BREADTH.id||id==='top_confirm';`);
src = patch(src, `        : r===BREADTH
        ? cfg.rules[i].action!=='ignore'&&Object.hasOwn(data.breadthSignals?.events??{},data.dates[t])`,
`        : r===BREADTH
        ? cfg.rules[i].action!=='ignore'&&Object.hasOwn(data.breadthSignals?.events??{},data.dates[t])
        : r.id==='top_confirm'
        ? cfg.rules[i].action!=='ignore'&&Object.hasOwn(data.topConfirmSignals?.events??{},data.dates[t])`);
src = patch(src, `(r===TRIANGLE?LEGACY_TRIANGLE:r===GFSI?GFSI:r===BREADTH?BREADTH:null)`, `(r===TRIANGLE?LEGACY_TRIANGLE:r===GFSI?GFSI:r===BREADTH?BREADTH:r.id==='top_confirm'?r:null)`);
const ctx = {console, Date, Math, JSON, Number, Object, Array, Set, Map, WeakMap, Float64Array, Int8Array, Error, String, Boolean, isFinite, RegExp, Infinity, NaN, Symbol};
ctx.globalThis = ctx; vm.createContext(ctx); vm.runInContext(src, ctx);
const C = ctx.CustomBacktest;

// ---------- 输入 ----------
const I = frozenInputs();
const live = json(new URL('public/daily-live.json', ROOT));
const breadth = json(new URL('public/breadth-signals.json', ROOT));
const reg = id => json(new URL(`tracking/registrations/${id}.json`, ROOT)).configSnapshot;
const EXETER = reg('custom-exeter-15c'), CHAO = reg('custom-chao-1-combined');
const alt = json(`${BEST}/data_alt.json`);
const vixByDate = new Map(alt.series.dates.map((d, i) => [d, alt.series.vix[i]]));
const s41Starts = new Set(readFileSync(`${BEST}/vix_term_history.csv`, 'utf8').trim().split('\n').slice(1)
  .map(l => l.split(',')).filter(([, v]) => Number(v) < 0).map(([d]) => d));

let EXT = null;  // 续算：daily-live.json 的 customHistory（2026-10-23 起）
const dataFor = cfg => C.extendInputs(I.panel, EXT, I.rates, EXT ? live.vixTermRelease : I.vix, cfg, I.gfsi, I.bb, I.rz, breadth);

// ---------- 序列（随是否续算重建）----------
let S;
function series(D) {
  const n = D.dates.length, qi = D.symbols.findIndex(x => x.symbol === 'QQQ'), close = new Float64Array(n);
  close[0] = 1; for (let t = 1; t < n; t++) close[t] = close[t - 1] * (1 + D.returns[t][qi]);
  let last = null;
  const vix = D.dates.map(d => { const v = vixByDate.get(d); if (v != null) last = v; return last; });
  S = {D, n, close, vix, tdc: D.yellowContext.tdc,
    red: D.signals.map(m => !!(m & 1)), redAd: D.signals.map(m => !!(m & 2)), brd: D.dates.map(d => Object.hasOwn(breadth.events, d))};
}
const sma = (k, t) => { if (t < k - 1) return NaN; let a = 0; for (let i = t - k + 1; i <= t; i++) a += S.close[i]; return a / k; };

// 确认条件。连续 N 天的条件在第 N 天成立。
const COND = {
  ma: ({len = 50, persist = 3}) => t => { for (let i = t - persist + 1; i <= t; i++) if (!(S.close[i] < sma(len, i))) return false; return true; },
  dd: ({x = 0.05}) => (t, c0) => { let hi = 0; for (let i = c0; i <= t; i++) hi = Math.max(hi, S.close[i]); return S.close[t] <= hi * (1 - x); },
  tdc: ({th = 70, persist = 3}) => t => { for (let i = t - persist + 1; i <= t; i++) if (!(S.tdc[i] > th)) return false; return true; },
  vix: ({mult = 1.5, win = 20}) => t => { if (S.vix[t] == null || t < win) return false; let lo = Infinity; for (let i = t - win; i < t; i++) if (S.vix[i] != null) lo = Math.min(lo, S.vix[i]); return S.vix[t] >= mult * lo; },
  s41: () => t => s41Starts.has(S.D.dates[t]),
};
// 武装：任一预警亮灯即武装，最后一次亮灯后 K 个交易日内有效；每轮第一次满足条件的那天记一个确认；确认后要有新的亮灯日才重新武装。
function confirmEvents(cond, {K = 63, warn = t => S.red[t] || S.redAd[t] || S.brd[t]} = {}) {
  const events = {};
  let armedUntil = -1, cycleStart = -1, fired = false, lastWarn = -1;
  for (let t = 1; t < S.n; t++) {
    if (warn(t)) { if (t > armedUntil || fired) { cycleStart = t; fired = false; } armedUntil = t + K; lastWarn = t; }
    if (cycleStart >= 0 && t <= armedUntil && !fired && cond(t, cycleStart)) {
      events[S.D.dates[t]] = {warning: S.D.dates[lastWarn], cycleStart: S.D.dates[cycleStart]};
      fired = true;
    }
  }
  return {sourceRevision: '0'.repeat(40), through: S.D.dates.at(-1), events};
}

const setRule = (cfg, id, p) => { const c = structuredClone(cfg), r = c.rules.find(x => x.id === id); if (r) Object.assign(r, p); else c.rules.push({id, ...p}); return c; };
const noRed = c => setRule(setRule(c, 'red', {action: 'ignore'}), 'red_ad', {action: 'ignore'});
// 候选：预警级 stage（null = 不调仓只武装；数字 = 常态 × 乘数，30 天，优先级 70）+ 确认级清仓 D 天、优先级 prio
function candidate(base, {stage = null, D = 30, prio = 96, stagePrio = 70, ids = ['red', 'red_ad', 'breadth']} = {}) {
  let c = structuredClone(base);
  for (const id of ids) c = setRule(c, id, stage === null ? {action: 'ignore', value: 0, days: 30, priority: stagePrio} : {action: 'scale', value: stage, days: 30, priority: stagePrio});
  return setRule(c, 'top_confirm', {action: 'flat', value: 0, days: D, priority: prio});
}
function run(cfg, top) {
  const data = dataFor(cfg);
  if (top) data.topConfirmSignals = top;
  return C.run(data, {...cfg, end: EXT ? data.meta.end : cfg.end ?? data.meta.end});
}

const rows = [['节', '方案', '确认次数', '区间末日', '全样本年化', '全样本回撤', '全样本夏普', '前半年化', '前半回撤', '前半夏普', '后半年化', '后半回撤', '后半夏普']];
const log = [];
function record(section, name, res, nEv = '') {
  const s = summary(res, '2016-10-21'), f = x => [pct(x.cagr), pct(x.mdd), x.sharpe.toFixed(3)];
  rows.push([section, name, nEv, res.range.end, ...f(s.full), ...f(s.A), ...f(s.B)]);
  log.push(`${section} | ${name.padEnd(34)} | 全 ${f(s.full).join(' / ')} | 前 ${f(s.A).join(' / ')} | 后 ${f(s.B).join(' / ')}${nEv !== '' ? ` | 确认 ${nEv} 次` : ''}`);
  return s;
}
const FAMILIES = [
  ['MA50', COND.ma({len: 50})], ['MA20', COND.ma({len: 20})], ['DD5', COND.dd({x: 0.05})], ['TDC70', COND.tdc({})], ['VIX', COND.vix({})],
];
const STAGES = [['不调仓', null], ['×0.7', 0.7], ['×0.5', 0.5]];
const evRows = [['口径', '确认日', '武装的预警日', '本轮首个预警日']];

function grid(section, base, {families = FAMILIES, stages = STAGES, events = false} = {}) {
  for (const [fn, cond] of families) {
    const top = confirmEvents(cond);
    if (events) for (const [d, e] of Object.entries(top.events)) evRows.push([fn, d, e.warning, e.cycleStart]);
    for (const [sn, st] of stages) record(section, `${fn} 确认 + 预警${sn}`, run(candidate(base, {stage: st}), top), Object.keys(top.events).length);
  }
}

// ---------- 1. 对照（冻结面板到 2026-10-22）----------
series(I.panel);
record('1 对照', '现状 Exeter 15c', run(EXETER));
record('1 对照', '两种红点都不响应', run(noRed(EXETER)));
record('1 对照', '只关实心红点', run(setRule(EXETER, 'red', {action: 'ignore'})));
record('1 对照', '只关空心红点', run(setRule(EXETER, 'red_ad', {action: 'ignore'})));
for (const d of [10, 20, 30, 63]) record('1 对照', `现状 + 宽度背离清仓 ${d} 日`, run(setRule(EXETER, 'breadth', {action: 'flat', value: 0, days: d, priority: 99})));
for (const v of [0.7, 0.5]) record('1 对照', `现状 + 宽度背离 ×${v} 30 日（优先级 70）`, run(setRule(EXETER, 'breadth', {action: 'scale', value: v, days: 30, priority: 70})));

// ---------- 2. 登记的 15 个组合 + 登记后补的 S41 ----------
grid('2 登记组合', EXETER, {events: true});
grid('2b 登记后补', EXETER, {families: [['S41倒挂', COND.s41()]], events: true});
// 拆开看：只有预警级减仓、没有确认级（top_confirm 规则在，但没有事件）
for (const [sn, st] of STAGES.slice(1)) record('2b 登记后补', `只减仓不确认：三种预警都${sn}`, run(candidate(EXETER, {stage: st})));

// ---------- 3. 结构变体（MA50 / DD5，预警 ×0.5）----------
for (const [fn, cond] of [['MA50', COND.ma({len: 50})], ['DD5', COND.dd({x: 0.05})]]) {
  for (const K of [21, 126]) record('3 结构', `${fn} 武装 ${K} 日`, run(candidate(EXETER, {stage: 0.5}), confirmEvents(cond, {K})));
  for (const D of [10, 63]) record('3 结构', `${fn} 清仓 ${D} 日`, run(candidate(EXETER, {stage: 0.5, D}), confirmEvents(cond)));
  record('3 结构', `${fn} 只由实心红点武装`, run(candidate(EXETER, {stage: 0.5}), confirmEvents(cond, {warn: t => S.red[t]})));
  record('3 结构', `${fn} 确认优先级 99`, run(candidate(EXETER, {stage: 0.5, prio: 99}), confirmEvents(cond)));
  record('3 结构', `${fn} 实心照旧清仓，空心/宽度分级`, run(candidate(EXETER, {stage: 0.5, ids: ['red_ad', 'breadth']}), confirmEvents(cond, {warn: t => S.redAd[t] || S.brd[t]})));
}
// 确认清仓的优先级 96 会压住实心蓝点（95）和 GFSI（94）；放到 93，让底部信号能接管
for (const [fn, cond] of [['MA50', COND.ma({len: 50})], ['DD5', COND.dd({x: 0.05})], ['TDC70', COND.tdc({})], ['VIX', COND.vix({})]])
  record('3 结构', `${fn} 预警×0.7，确认优先级 93`, run(candidate(EXETER, {stage: 0.7, prio: 93}), confirmEvents(cond)));
// 预警级优先级 70 压不住 GFSI（94）、vix反转（99）的 4 倍抄底仓；放到 96 能压住 GFSI，但也会盖过更严的黄点清仓（95），确认级相应放到 98
record('3 结构', '只减仓×0.5，预警优先级 96', run(candidate(EXETER, {stage: 0.5, stagePrio: 96, prio: 98})));
for (const [fn, cond] of [['MA50', COND.ma({len: 50})], ['DD5', COND.dd({x: 0.05})], ['TDC70', COND.tdc({})]])
  record('3 结构', `${fn} 预警×0.5 优先级 96，确认优先级 98`, run(candidate(EXETER, {stage: 0.5, stagePrio: 96, prio: 98}), confirmEvents(cond)));
const one = {...structuredClone(EXETER), baseExposure: 1};
record('3 结构', '常态 1 倍：现状', run(one));
record('3 结构', '常态 1 倍：两种红点都不响应', run(noRed(one)));
for (const [fn, cond] of FAMILIES.slice(0, 3)) record('3 结构', `常态 1 倍：${fn} 确认 + 预警×0.5`, run(candidate(one, {stage: 0.5}), confirmEvents(cond)));

// ---------- 4. 确认早晚：回撤幅度与均线长度 ----------
for (const x of [0.01, 0.02, 0.03, 0.05, 0.08, 0.10]) for (const [sn, st] of [['不调仓', null], ['×0.5', 0.5]])
  record('4 早晚', `回撤 ${x * 100}% 确认 + 预警${sn}`, run(candidate(EXETER, {stage: st}), confirmEvents(COND.dd({x}))));
for (const len of [5, 10, 20, 50, 100]) record('4 早晚', `${len} 日线连 3 天 + 预警×0.5`, run(candidate(EXETER, {stage: 0.5}), confirmEvents(COND.ma({len}))));

// ---------- 5. Chao#1 ----------
record('5 Chao#1', '现状', run(CHAO));
record('5 Chao#1', '两种红点都不响应', run(noRed(CHAO)));
grid('5 Chao#1', CHAO, {families: [...FAMILIES, ['S41倒挂', COND.s41()]], stages: [['不调仓', null], ['×0.5', 0.5]]});

// ---------- 6. 不对称：确认之后纳指怎么走，对照 vix反转 ----------
const asym = [];
{
  const {close, n, D} = S, idx = new Map(D.dates.map((d, i) => [d, i])), start = idx.get('2007-01-03');
  const fwd = (i, h) => i + h < n ? close[i + h] / close[i] - 1 : null;
  const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
  const all = h => mean([...Array(n).keys()].filter(i => i >= start && i + h < n).map(i => fwd(i, h)));
  asym.push(`基准（2007 起每个交易日）：之后 30 日纳指平均 ${pct(all(30))}，34 日 ${pct(all(34))}`);
  for (const [fn, cond] of [...FAMILIES, ['S41倒挂', COND.s41()]]) {
    const ev = Object.keys(confirmEvents(cond).events).map(d => idx.get(d)).filter(i => fwd(i, 30) !== null);
    asym.push(`${fn} 确认 ${ev.length} 次：之后 30 日纳指平均 ${pct(mean(ev.map(i => fwd(i, 30))))}，为负 ${ev.filter(i => fwd(i, 30) < 0).length} 次`);
  }
  const vr = Object.entries(I.vix.events).map(([d]) => idx.get(d)).filter(i => i !== undefined && fwd(i, 34) !== null);
  asym.push(`vix反转 ${vr.length} 次：之后 34 日纳指平均 ${pct(mean(vr.map(i => fwd(i, 34))))}，为负 ${vr.filter(i => fwd(i, 34) < 0).length} 次`);
  // 空仓天数：现状里红点胜出的日子，对比各口径「预警不调仓」时确认清仓胜出的日子
  const share = (res, ids) => { const p = Object.values(res.details.points); return pct(p.filter(x => ids.includes(x.winningRule)).length / p.length); };
  asym.push(`现状：实心/空心红点清仓胜出的交易日占 ${share(run(EXETER), ['red', 'red_ad'])}`);
  for (const [fn, cond] of [...FAMILIES, ['S41倒挂', COND.s41()]])
    asym.push(`${fn} 确认 + 预警不调仓：确认清仓胜出的交易日占 ${share(run(candidate(EXETER), confirmEvents(cond)), ['top_confirm'])}`);
}

// ---------- 6b. 红点生效段逐段：现状里红点胜出的连续日子，对比两种红点都不响应；并列各口径在该段第一次确认时纳指已离本段高点多远 ----------
const SEG_FAMILIES = [...FAMILIES, ['S41倒挂', COND.s41()]];
const segRows = [['段首信号日', '段末信号日', '天数', '实心胜出日', '空心胜出日', '段内纳指', '现状（含段后20日）', '无红点（含段后20日）', '差',
  '只关实心（含段后20日）', '只关实心时红点清仓日', '只关空心（含段后20日）', '只关空心时红点清仓日', ...SEG_FAMILIES.map(([k]) => `${k} 确认（离本段高点）`)]];
{
  const now = run(EXETER).details.points, none = run(noRed(EXETER)).details.points, days = Object.keys(now);
  const noSolid = run(setRule(EXETER, 'red', {action: 'ignore'})).details.points, noHollow = run(setRule(EXETER, 'red_ad', {action: 'ignore'})).details.points;
  const {close, D} = S, idx = new Map(D.dates.map((d, i) => [d, i]));
  const firsts = SEG_FAMILIES.map(([, c]) => Object.keys(confirmEvents(c).events));
  // 两种红点同时生效时按规则顺序记在实心名下，所以「实心胜出日」也包含空心同时亮着的日子
  const segs = [];
  for (const d of days) {
    const w = now[d].winningRule, on = w === 'red' || w === 'red_ad';
    if (!on) { if (segs.at(-1)) segs.at(-1).open = false; continue; }
    if (!segs.at(-1)?.open) segs.push({start: d, end: d, red: 0, redAd: 0, open: true});
    const s = segs.at(-1); s.end = d; if (w === 'red') s.red++; else s.redAd++;
  }
  for (const s of segs) {
    const i0 = days.indexOf(s.start) - 1, i1 = Math.min(days.length - 1, days.indexOf(s.end) + 20);
    const a = now[days[i1]].nav / now[days[i0]].nav, b = none[days[i1]].nav / none[days[i0]].nav;
    // 只关一种红点时：同一窗口的净值变化，以及本段里另一种红点清仓胜出的天数
    const alt = p => [pct(p[days[i1]].nav / p[days[i0]].nav - 1), days.slice(i0 + 1, days.indexOf(s.end) + 1).filter(d => ['red', 'red_ad'].includes(p[d].winningRule)).length];
    const sig0 = now[s.start].signalDate, sig1 = now[s.end].signalDate, j0 = idx.get(sig0), j1 = idx.get(sig1);
    // 括号里是确认日收盘离本段首个信号日以来最高收盘的回撤
    const conf = ev => { const d = ev.find(x => x >= sig0 && x <= sig1); if (!d) return '—'; const j = idx.get(d); let hi = 0; for (let i = j0; i <= j; i++) hi = Math.max(hi, close[i]); return `${d}（${pct(close[j] / hi - 1)}）`; };
    segRows.push([sig0, sig1, j1 - j0 + 1, s.red, s.redAd, pct(close[j1] / close[j0] - 1), pct(a - 1), pct(b - 1), pct(a / b - 1), ...alt(noSolid), ...alt(noHollow), ...firsts.map(conf)]);
  }
}

// ---------- 7. 接上续算行情（到 daily-live.json 末日）----------
EXT = live.customHistory;
series(dataFor(candidate(EXETER, {stage: 0.5})));
record('7 含续算', '现状 Exeter 15c', run(EXETER));
record('7 含续算', '两种红点都不响应', run(noRed(EXETER)));
grid('7 含续算', EXETER, {families: [...FAMILIES, ['S41倒挂', COND.s41()]]});

const csv = r => r.map(x => /[",\n]/.test(String(x)) ? `"${String(x).replace(/"/g, '""')}"` : x).join(',');
writeFileSync(new URL('结果.csv', OUT), rows.map(csv).join('\n') + '\n');
writeFileSync(new URL('确认事件.csv', OUT), evRows.map(csv).join('\n') + '\n');
writeFileSync(new URL('红点段.csv', OUT), segRows.map(csv).join('\n') + '\n');
console.log(log.join('\n'));
console.log('\n' + asym.join('\n'));
console.log('\n' + segRows.map(r => r.join(' | ')).join('\n'));
console.log(`\n已写入 docs/顶部确认/结果.csv（${rows.length - 1} 行）、确认事件.csv（${evRows.length - 1} 行）、红点段.csv（${segRows.length - 1} 段）`);
