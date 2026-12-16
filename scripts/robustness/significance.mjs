// 显著性与执行检验：整体显著性（HAC t、PSR、DSR、PBO）、逐模块按事件统计、持仓段、交易成本、执行延迟。
// 说明见 docs/robustness-check.md 的"显著性与执行检验"一节。只描述，不判通过；五条判据仍由 check.mjs 判定。
//
//   node scripts/robustness/significance.mjs [--settings 导出的设置.json]
//   其他参数：--draws 500 --seed 20261212 --width 0.2 --delay-seeds 120 --inputs 面板.json --gfsi 信号.json
//             --out 目录 --workers N --quick（几十秒，只确认能跑，结果不能用来下结论）
// 不给 --settings 时用 tracking/config.json 里正在跟踪的配置。
import {Worker} from 'node:worker_threads';
import {availableParallelism} from 'node:os';
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {loadEngine, run, frozenInputs, readSettings, clone, rng, median, pct} from './lib.mjs';
import {KNOBS, applyValues, jointDraws} from './knobs.mjs';

const argv = process.argv.slice(2), opt = {};
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--quick') opt.quick = true;
  else if (a.startsWith('--')) opt[a.slice(2)] = argv[++i];
  else throw new Error(`看不懂的参数：${a}`);
}
const DRAWS = Number(opt.draws ?? (opt.quick ? 16 : 500)), SEED = Number(opt.seed ?? 20261212), WIDTH = Number(opt.width ?? 0.2);
const DELAY_SEEDS = Number(opt['delay-seeds'] ?? (opt.quick ? 4 : 120));
const OUT = opt.out ?? `significance-report-${new Date().toISOString().slice(0, 10)}`;
const ROOT = new URL('../../', import.meta.url);
const INPUTS = {panel: opt.inputs, gfsi: opt.gfsi};
const cfg = opt.settings ? readSettings(opt.settings) : clone(JSON.parse(readFileSync(new URL('tracking/config.json', ROOT), 'utf8')).custom);
const t0 = Date.now();

// ---------- 统计工具 ----------
const sum = a => { let s = 0; for (const x of a) s += x; return s; };
const mean = a => sum(a) / a.length;
const sd = a => { const m = mean(a); let s = 0; for (const x of a) s += (x - m) ** 2; return Math.sqrt(s / (a.length - 1)); };
const sharpe = r => mean(r) / sd(r);
function moments(r) { const m = mean(r); let s2 = 0, s3 = 0, s4 = 0; for (const x of r) { const d = x - m; s2 += d * d; s3 += d ** 3; s4 += d ** 4; } const n = r.length, v = s2 / n; return {skew: s3 / n / v ** 1.5, kurt: s4 / n / v ** 2}; }
function erfc(x) { const z = Math.abs(x), t = 1 / (1 + 0.5 * z); const r = t * Math.exp(-z * z - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277))))))))); return x >= 0 ? r : 2 - r; }
const Phi = x => 0.5 * erfc(-x / Math.SQRT2);
function PhiInv(p) { // Acklam
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239],
    b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572],
    c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783],
    d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416], pl = 0.02425;
  if (p < pl) { const q = Math.sqrt(-2 * Math.log(p)); return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1); }
  if (p > 1 - pl) return -PhiInv(1 - p);
  const q = p - 0.5, r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}
// Newey-West 长期方差（Bartlett 核）
function nwLrv(r, L) { const m = mean(r), n = r.length, x = r.map(v => v - m); let g0 = 0; for (const v of x) g0 += v * v; g0 /= n; let s = g0;
  for (let k = 1; k <= L; k++) { let g = 0; for (let i = k; i < n; i++) g += x[i] * x[i - k]; s += 2 * (1 - k / (L + 1)) * g / n; } return {s, g0}; }
const GAMMA = 0.5772156649015329;
const expectedMaxSharpe = (V, N) => N <= 1 ? 0 : Math.sqrt(V) * ((1 - GAMMA) * PhiInv(1 - 1 / N) + GAMMA * PhiInv(1 - 1 / (N * Math.E)));
const ANN = Math.sqrt(252);
const lr = nav => nav.slice(1).map((v, i) => Math.log(v / nav[i]));

// ---------- 并行 ----------
const N_WORKERS = Number(opt.workers ?? Math.max(1, availableParallelism()));
const workers = Array.from({length: N_WORKERS}, () => new Worker(new URL('./sig-worker.mjs', import.meta.url)));
async function runAll(jobs, label) {
  const out = new Array(jobs.length); let next = 0, done = 0;
  await Promise.all(workers.map(w => new Promise(resolve => {
    const feed = () => { if (next >= jobs.length) { w.off('message', on); return resolve(); } const i = next++; w.postMessage({i, inputs: INPUTS, ...jobs[i]}); };
    const on = m => { out[m.i] = m; if (++done % 50 === 0 || done === jobs.length) process.stderr.write(`\r${label} ${done}/${jobs.length}   `); feed(); };
    w.on('message', on); feed();
  })));
  process.stderr.write('\n');
  const bad = out.filter(m => m.error);
  if (bad.length) throw new Error(`${label}: ${bad.length} 次回测出错，例：${bad[0].error}`);
  return out;
}

// ---------- 主回测 ----------
const C = loadEngine();
const I = frozenInputs(INPUTS.panel);
const gfsiOverride = INPUTS.gfsi ? {gfsi: JSON.parse(readFileSync(INPUTS.gfsi, 'utf8'))} : {};
function go(c, costFn) {
  const X = {...I, ...gfsiOverride};
  const data = C.extendInputs(X.panel, null, X.rates, X.vix, c, X.gfsi, X.bb, X.rz);
  if (costFn) { const bil = data.symbols.findIndex(s => s.symbol === 'BIL'); data.costs = data.costs.map(row => row.map((v, j) => j === bil ? v : costFn(v))); }
  return C.run(data, {...c, end: c.end ?? data.meta.end});
}
function pack(res) {
  const H = res.history, P = res.details.points;
  return {nav: H.map(p => p.nav), dates: H.map(p => p.date), tex: H.map(p => P[p.date].targetExposure),
    hold: H.map(p => P[p.date].targetHoldings.map(x => x[0]).sort().join('+')), win: H.map(p => P[p.date].winningRule), m: res.metrics, bm: res.benchmarkMetrics};
}
const base = pack(go(clone(cfg)));
const dates = base.dates, T = dates.length, years = (Date.parse(dates.at(-1)) - Date.parse(dates[0])) / 864e5 / 365.25;
const r0 = base.nav.slice(1).map((v, i) => v / base.nav[i] - 1), lf = lr(base.nav);

// ---------- 1. 整体显著性 ----------
const sr = sharpe(r0), {skew, kurt} = moments(r0), n = r0.length;
const seSR = Math.sqrt((1 - skew * sr + (kurt - 1) / 4 * sr * sr) / (n - 1));
const hac = [5, 21, 63, 126].map(L => { const {s, g0} = nwLrv(r0, L); return {L, vif: s / g0, neff: n / (s / g0), t: mean(r0) / Math.sqrt(s / n)}; });
const byYear = {}; dates.slice(1).forEach((d, i) => { (byYear[d.slice(0, 4)] ??= []).push(lf[i]); });
const yearly = Object.entries(byYear).map(([y, v]) => ({y, ret: Math.exp(sum(v)) - 1, log: sum(v), days: v.length}));
const fullYears = yearly.filter(y => y.days >= 200);
const yearlyT = mean(fullYears.map(y => y.log)) / sd(fullYears.map(y => y.log)) * Math.sqrt(fullYears.length);
const psr = sr0 => Phi((sr - sr0) / seSR);

const cur = {}; for (const k of KNOBS) { const b = k.get(cfg); if (b !== undefined) cur[k.id] = b; }
const drawJobs = jointDraws(cur, {}, DRAWS, SEED, WIDTH).map(vals => { const c = clone(cfg); const engine = applyValues(c, vals); return {type: 'returns', cfg: c, engine}; });
const drawRets = (await runAll(drawJobs, '联合扰动')).map(m => m.ret);
const drawSR = drawRets.map(r => sharpe(r)), V = sd(drawSR) ** 2;
const srPct = drawSR.filter(x => x < sr).length / drawSR.length;
const dsrRows = [['扰动间的夏普方差', V], ['单次夏普的估计方差', seSR ** 2]].map(([label, v]) => ({label, cells: [10, 100, 1000, 10000, 100000].map(N => { const s0 = expectedMaxSharpe(v, N); return {N, sr0: s0 * ANN, dsr: psr(s0)}; })}));
const sr0Fail = (sr - PhiInv(0.95) * seSR) * ANN;
// CSCV PBO：在联合扰动的配置之间（S=16，12870 种划分）
function pbo(rets, S = 16) {
  const N = rets.length, L = rets[0].length, edges = Array.from({length: S + 1}, (_, i) => Math.round(i * L / S));
  const bs = rets.map(r => Array.from({length: S}, (_, b) => { let s = 0, q = 0; for (let t = edges[b]; t < edges[b + 1]; t++) { s += r[t]; q += r[t] * r[t]; } return [s, q, edges[b + 1] - edges[b]]; }));
  const shp = (j, mask) => { let s = 0, q = 0, c = 0; for (let b = 0; b < S; b++) if (mask[b]) { s += bs[j][b][0]; q += bs[j][b][1]; c += bs[j][b][2]; } const m = s / c; return m / Math.sqrt((q - c * m * m) / (c - 1)); };
  let below = 0, splits = 0; const oosOfBest = [];
  const rec = (start, chosen, mask) => {
    if (chosen === S / 2) {
      const inv = mask.map(x => !x); let best = 0, bv = -Infinity; const oos = new Array(N);
      for (let j = 0; j < N; j++) { const a = shp(j, mask); if (a > bv) { bv = a; best = j; } oos[j] = shp(j, inv); }
      const w = oos.filter(x => x <= oos[best]).length / (N + 1);
      if (Math.log(w / (1 - w)) <= 0) below++; splits++; oosOfBest.push(oos[best] * ANN); return;
    }
    for (let b = start; b < S; b++) { mask[b] = true; rec(b + 1, chosen + 1, mask); mask[b] = false; }
  };
  rec(0, 0, new Array(S).fill(false));
  return {pbo: below / splits, splits, oosMedian: median(oosOfBest)};
}
const PBO = drawRets.length >= 10 ? pbo(drawRets) : null;

// ---------- 2. 逐模块按事件 ----------
const variants = [];
const ruleOn = id => { const r = cfg.rules.find(x => x.id === id); return r && r.action !== 'ignore'; };
const ignore = id => c => { c.rules.find(r => r.id === id).action = 'ignore'; };
const RULE_LABEL = {triangle: 'vix反转', gfsi: 'GFSI', blue: '蓝点', red: '红点', red_ad: '红点(AD)', yellow: '黄点', ccc_top: 'CCC见顶', ccc_stress: 'CCC压力', ccc_above: 'CCC高于线', ccc_bot: 'CCC见底', blue_soft: '空心蓝点'};
for (const r of cfg.rules) if (ruleOn(r.id)) variants.push({id: r.id, label: RULE_LABEL[r.id] ?? r.id, f: ignore(r.id)});
const bottom = ['triangle', 'gfsi', 'blue'].filter(ruleOn);
if (bottom.length > 1) variants.push({id: 'bottom', label: `抄底模块合计（${bottom.map(id => RULE_LABEL[id]).join('、')}）`, f: c => bottom.forEach(id => ignore(id)(c))});
const SWITCHES = [['bearGateEnabled', '熊市闸门'], ['revisionZeroGateReleaseEnabled', '盈利修正零点解除'], ['cccAboveBbConfirmEnabled', 'BB 确认'], ['cccStressBbReleaseEnabled', 'BB 解除'], ['gfsiAboveCapEnabled', 'GFSI限高']];
for (const [k, label] of SWITCHES) if (cfg[k]) variants.push({id: k, label, f: c => { c[k] = false; }});
if (cfg.momentum?.lookbackVote) variants.push({id: 'lookbackVote', label: '动量回看投票', f: c => { c.momentum.lookbackVote = false; }});
if (cfg.asset === 'momentum') variants.push({id: 'asset', label: 'SOXX/QQQ 动量（对比只用 QQQ）', f: c => { c.asset = 'QQQ'; }});
const R = rng(SEED);
const modules = variants.map(v => {
  const c = clone(cfg); v.f(c);
  let o; try { o = pack(go(c)); } catch (e) { return {...v, error: e.message}; }
  const lo = lr(o.nav), d = lf.map((x, i) => x - lo[i]), tot = sum(d);
  const idx = []; for (let t = 0; t < T - 1; t++) if (Math.abs(base.tex[t] - o.tex[t]) > 0.05 || base.hold[t] !== o.hold[t]) idx.push(t);
  const eps = []; for (const t of idx) { if (eps.length && t - eps.at(-1).at(-1) <= 6) eps.at(-1).push(t); else eps.push([t]); }
  const ep = eps.map(e => { const a = e[0], b = Math.min(e.at(-1) + 2, T - 1); return {from: dates[a + 1], to: dates[b], c: sum(d.slice(a, b))}; });
  const cs = ep.map(e => e.c), k = cs.length;
  const sorted = [...cs].sort((x, y) => tot >= 0 ? y - x : x - y);
  const boot = k ? Array.from({length: 5000}, () => { let s = 0; for (let i = 0; i < k; i++) s += cs[Math.floor(R() * k)]; return s; }).sort((x, y) => x - y) : [0];
  return {id: v.id, label: v.label, off: o.m, dlog: tot, dCagr: base.m.cagr - o.m.cagr, dMdd: base.m.mdd - o.m.mdd, n: k, pos: cs.filter(x => x > 0).length,
    t: k > 2 ? mean(cs) / sd(cs) * Math.sqrt(k) : NaN, ci: [boot[Math.floor(0.025 * boot.length)], boot[Math.floor(0.975 * boot.length)]],
    pLE0: boot.filter(x => x <= 0).length / boot.length, drop1: sum(cs) - (sorted[0] ?? 0), drop3: sum(cs) - sum(sorted.slice(0, 3)),
    coverage: tot ? sum(cs) / tot : NaN, top: [...ep].sort((x, y) => Math.abs(y.c) - Math.abs(x.c)).slice(0, 3)};
});

// ---------- 3. 持仓段 ----------
const key = base.win.map((w, i) => `${w}|${base.hold[i]}|${Math.round(base.tex[i] * 4) / 4}`);
const segs = []; let s0 = 0;
for (let i = 1; i < T; i++) if (key[i] !== key[i - 1]) { segs.push([s0, i]); s0 = i; }
segs.push([s0, T]);
const segRet = segs.filter(([a, b]) => Math.min(b, T - 1) > a).map(([a, b]) => ({a, rule: base.win[a] ?? '常态', r: sum(lf.slice(a, Math.min(b, T - 1)))}));
const sr_ = segRet.map(s => s.r), segT = mean(sr_) / sd(sr_) * Math.sqrt(sr_.length), segTot = sum(sr_);
const topShare = q => sum([...sr_].sort((x, y) => y - x).slice(0, q)) / segTot;
const byRule = {}; for (const s of segRet) (byRule[s.rule] ??= []).push(s.r);
const dayCount = {}; base.win.forEach(w => { dayCount[w ?? '常态'] = (dayCount[w ?? '常态'] ?? 0) + 1; });

// ---------- 4. 成本 ----------
const costRows = [0, 1, 2, 3, 5, 10, 20].map(m => ({kind: '倍数', v: m, ...go(clone(cfg), c => c * m).metrics}));
const addRows = [5, 10, 25, 50, 100].map(bp => ({kind: '加点', v: bp, ...go(clone(cfg), c => c + bp / 1e4).metrics}));
const at = bp => go(clone(cfg), c => c + bp / 1e4).metrics;
function solve(pred) { let lo = 0, hi = 2000; if (!pred(at(hi))) return null; for (let i = 0; i < (opt.quick ? 4 : 14); i++) { const mid = (lo + hi) / 2; if (pred(at(mid))) hi = mid; else lo = mid; } return hi; }
const bm = base.bm;
const breakeven = [
  {label: '年化少 10 个百分点', bp: solve(m => m.cagr <= base.m.cagr - 0.10)},
  {label: `夏普降到 QQQ 持有（${bm.sharpe.toFixed(2)}）`, bp: solve(m => m.sharpe <= bm.sharpe)},
  {label: `年化降到 QQQ 持有（${pct(bm.cagr)}）`, bp: solve(m => m.cagr <= bm.cagr)},
];

// ---------- 5. 执行延迟 ----------
const delayJobs = [1, 2, 3].map(k => ({type: 'delay', cfg, k}));
const PS = [0.05, 0.1, 0.2, 0.57];
for (const p of PS) for (let s = 1; s <= DELAY_SEEDS; s++) delayJobs.push({type: 'delay', cfg, p, seed: 1000 + s});
const dres = (await runAll(delayJobs, '执行延迟')).map(m => m.m);
await Promise.all(workers.map(w => w.terminate()));
const fixed = dres.slice(0, 3);
if (Math.abs(fixed[0].cagr - base.m.cagr) > 1e-9) throw new Error('延迟引擎在 lag=1 时与原引擎不一致');
const randomDelay = PS.map((p, i) => { const ms = dres.slice(3 + i * DELAY_SEEDS, 3 + (i + 1) * DELAY_SEEDS), md = ms.map(m => m.mdd).sort((a, b) => a - b);
  return {p, cagr: median(ms.map(m => m.cagr)), mdd: median(md), worst10: md[Math.floor(md.length * 0.1)], tail: md.filter(x => x < -0.5).length / md.length}; });

// ---------- 报告 ----------
const f2 = x => x.toFixed(2), f3 = x => x.toFixed(3), sg = x => (x >= 0 ? '+' : '') + x.toFixed(2);
const fm = m => `${pct(m.cagr)} / ${pct(m.mdd)} / ${f3(m.sharpe)}`;
const L = [];
L.push('# 显著性与执行检验报告', '', `生成于 ${new Date().toISOString()}，用时 ${((Date.now() - t0) / 60000).toFixed(1)} 分钟。说明见 docs/robustness-check.md 的"显著性与执行检验"一节。本报告只描述，不判通过。`, '');
if (opt.quick) L.push('**快速模式：抽样很少，结果不能用来下结论。**', '');
L.push(`设置：${cfg.name ?? '（未命名）'}，${dates[0]} → ${dates.at(-1)}；历史信号输入 ${INPUTS.panel ?? 'public/custom-inputs.json'}（版本 ${I.panel.meta.signalRevision}，哈希 ${String(I.panel.meta.inputHash).slice(0, 12)}）；GFSI 信号 ${INPUTS.gfsi ?? 'public/gfsi-signals.json'}。`, '',
  `全样本 ${fm(base.m)}（年化 / 最大回撤 / 夏普）；QQQ 持有 ${fm(bm)}。`, '');

L.push('## 1. 整体显著性', '', `日收益偏度 ${f2(skew)}，峰度 ${kurt.toFixed(1)}（正态为 3）。`, '',
  '| 口径 | t 值 | 方差膨胀 | 有效样本 |', '|---|---|---|---|', `| 独立同分布 | ${f2(mean(r0) / sd(r0) * Math.sqrt(n))} | 1 | ${n} |`);
for (const h of hac) L.push(`| Newey-West 带宽 ${h.L} 日 | ${f2(h.t)} | ${f2(h.vif)} | ${h.neff.toFixed(0)} |`);
L.push('', `按自然年（满 200 个交易日的 ${fullYears.length} 年）：t = ${f2(yearlyT)}；亏损年份 ${yearly.filter(y => y.ret < 0).map(y => `${y.y}（${pct(y.ret)}）`).join('、') || '无'}。`, '',
  `真实夏普高于某个值的概率（PSR，计入偏度峰度）：${[1.0, 1.2, 1.3, 1.4].map(b => `> ${b.toFixed(1)}：${pct(psr(b / ANN))}`).join('；')}。`, '',
  `联合扰动（±${WIDTH * 100}%，${drawSR.length} 次，种子 ${SEED}）：夏普中位数 ${f3(median(drawSR) * ANN)}，标准差 ${f3(Math.sqrt(V) * ANN)}；现值排在第 ${(srPct * 100).toFixed(1)} 百分位。`, '');
if (PBO) L.push(`PBO（CSCV，16 段，${PBO.splits} 种划分，在扰动配置之间）：${pct(PBO.pbo)}；样本内最好的配置在样本外的夏普中位数 ${f2(PBO.oosMedian)}。50% 上下说明邻域内的排名是噪声。`, '');
L.push('**DSR**（试了 N 个配置、挑最好的之后，真实夏普仍大于 0 的概率；括号内为运气门槛 SR0，年化）：', '', `| 试验间夏普方差取 | ${dsrRows[0].cells.map(c => `N=${c.N}`).join(' | ')} |`, `|---|${dsrRows[0].cells.map(() => '---').join('|')}|`);
for (const r of dsrRows) L.push(`| ${r.label} | ${r.cells.map(c => `${pct(c.dsr, 2)}（${f2(c.sr0)}）`).join(' | ')} |`);
L.push('', `DSR 要跌破 95%，运气门槛 SR0 得超过 ${f2(sr0Fail)}。DSR 只校正"同一段数据上挑参数"，不管前视、数据时点和执行时机。`, '');

L.push('## 2. 逐模块按事件', '', '逐个关掉模块（规则设为忽略、开关关闭），与完整策略目标不同的日子按间隔 ≤ 5 个交易日合并成事件。贡献 = 完整策略比关掉后多出的对数收益（0.10 ≈ 净值多 10.5%）。自助区间按事件重抽 5000 次。', '',
  '| 模块 | 关掉后 | 贡献 | 事件（赚的） | t（按事件） | 自助 95% 区间 | 去掉最好 1 次 | 去掉最好 3 次 | 回撤变化 |', '|---|---|---|---|---|---|---|---|---|');
for (const m of modules) {
  if (m.error) { L.push(`| ${m.label} | 出错：${m.error.slice(0, 60)} | | | | | | | |`); continue; }
  L.push(`| ${m.label} | ${fm(m.off)} | ${sg(m.dlog)} | ${m.n}（${m.pos}） | ${Number.isFinite(m.t) ? f2(m.t) : '—'} | [${sg(m.ci[0])}, ${sg(m.ci[1])}] | ${sg(m.drop1)} | ${sg(m.drop3)} | ${m.dMdd >= 0 ? '+' : ''}${(m.dMdd * 100).toFixed(1)}pp |`);
}
L.push('', '贡献最大的 3 次事件：', '');
for (const m of modules.filter(m => !m.error && m.n)) L.push(`- ${m.label}：${m.top.map(e => `${e.from} → ${e.to} ${sg(e.c)}`).join('；')}`);
L.push('', '读法：贡献为正但"去掉最好 3 次"≤ 0 的模块，靠一两次事件撑着，统计上说明不了以后还会管用。防守型规则看"回撤变化"（正数 = 这条规则让回撤少了多少），不看收益。', '');

L.push('## 3. 持仓段', '', `按"胜出规则 + 目标持仓 + 目标倍数（取到 0.25）"切段：${sr_.length} 段（每年 ${(sr_.length / years).toFixed(1)} 段），段收益 t = ${f2(segT)}。`,
  `前 5 / 10 / 20 / 40 段占全部对数收益的 ${[5, 10, 20, 40].map(q => pct(topShare(q), 0)).join(' / ')}。`, '', '| 胜出规则 | 段数 | 天数 | 对数收益 | t |', '|---|---|---|---|---|');
for (const [w, v] of Object.entries(byRule).sort((a, b) => sum(b[1]) - sum(a[1]))) L.push(`| ${RULE_LABEL[w] ?? w} | ${v.length} | ${dayCount[w] ?? 0} | ${sg(sum(v))} | ${v.length > 2 ? f2(mean(v) / sd(v) * Math.sqrt(v.length)) : '—'} |`);
L.push('');

L.push('## 4. 交易成本', '', `引擎已按资产收取单边成本（设置的成本倍数 ${cfg.costMultiplier ?? 1}），年换手 ${f2(base.m.turn_yr)} 倍。`, '', '| 成本 | 年化 / 回撤 / 夏普 |', '|---|---|');
for (const r of costRows) L.push(`| 现有成本 ×${r.v} | ${fm(r)} |`);
for (const r of addRows) L.push(`| 每笔额外加单边 ${r.v} 个基点 | ${fm(r)} |`);
L.push('', '盈亏平衡（每笔额外加的单边成本）：' + breakeven.map(b => `${b.label}：${b.bp === null ? '> 2000' : `约 ${b.bp.toFixed(0)}`} 个基点`).join('；') + '。', '');

L.push('## 5. 执行延迟', '', '| 执行 | 年化 / 回撤 / 夏普 | 回撤区间 |', '|---|---|---|');
for (const [i, m] of fixed.entries()) L.push(`| ${i === 0 ? '按时（次日收盘）' : `每笔都晚 ${i} 天`} | ${fm(m)} | ${m.window.join(' → ')} |`);
L.push('', `每天以概率 p 晚一天（${DELAY_SEEDS} 个种子）：`, '', '| p | 年化中位数 | 回撤中位数 | 最差 10% 回撤 | 回撤 < −50% 的比例 |', '|---|---|---|---|---|');
for (const d of randomDelay) L.push(`| ${d.p} | ${pct(d.cagr)} | ${pct(d.mdd)} | ${pct(d.worst10)} | ${pct(d.tail, 0)} |`);
L.push('', '提醒：延迟检验用的引擎常数取默认值；只换执行日，不改信号本身。', '');

mkdirSync(OUT, {recursive: true});
writeFileSync(`${OUT}/report.md`, L.join('\n'));
writeFileSync(`${OUT}/results.json`, JSON.stringify({options: {draws: DRAWS, seed: SEED, width: WIDTH, delaySeeds: DELAY_SEEDS, quick: !!opt.quick, inputs: INPUTS},
  base: {metrics: base.m, benchmark: bm}, overall: {sharpe: sr * ANN, skew, kurt, hac, yearly, yearlyT, perturbation: {median: median(drawSR) * ANN, sd: Math.sqrt(V) * ANN, percentile: srPct}, dsr: dsrRows, sr0Fail, pbo: PBO},
  modules, segments: {n: sr_.length, t: segT, top: [5, 10, 20, 40].map(topShare)}, costs: {rows: [...costRows, ...addRows].map(r => ({kind: r.kind, v: r.v, cagr: r.cagr, mdd: r.mdd, sharpe: r.sharpe})), breakeven},
  delay: {fixed, random: randomDelay}}, null, 1));
console.log(L.join('\n'));
console.log(`\n已写入 ${OUT}/report.md 和 results.json`);
