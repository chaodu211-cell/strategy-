// 固定的鲁棒性检验。规则见 docs/robustness-check.md，改规则先改文档。
//
//   只看基准（找孤锋）：
//     node scripts/robustness/check.mjs [--settings 导出的设置.json]
//   检验一个改动（基准 vs 候选，按五条标准判通过）：
//     node scripts/robustness/check.mjs [--settings 基准.json] --set triangle.days=34 --set yellow.unlock.tdcThreshold=53
//     node scripts/robustness/check.mjs --settings 基准.json --candidate 候选.json
//   设置里的其他开关用 --cfg 改（值按 JSON 读），如 --cfg momentum.lookbackVote=true
//   基准和候选可用不同的历史信号输入：--inputs 旧输入.json --candidate-inputs 新输入.json（默认都用 public/custom-inputs.json）
//   GFSI 底部信号也可分开给：--gfsi 基准.json --candidate-gfsi 候选.json（默认都用 public/gfsi-signals.json）
//
// 其他参数：--draws 500 --seed 20261212 --width 0.2 --split 2016-10-21 --out 目录 --workers N --quick
// 不给 --settings 时用 tracking/config.json 里正在跟踪的配置。
import {Worker} from 'node:worker_threads';
import {availableParallelism} from 'node:os';
import {readFileSync, writeFileSync, mkdirSync} from 'node:fs';
import {readSettings, clone, rng, median, pct, frozenInputs} from './lib.mjs';
import {KNOBS, applyValues, grid} from './knobs.mjs';

// ---------- 参数 ----------
const argv = process.argv.slice(2), opt = {set: [], cfg: []};
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--quick') opt.quick = true;
  else if (a === '--set') opt.set.push(argv[++i]);
  else if (a === '--cfg') opt.cfg.push(argv[++i]);
  else if (a.startsWith('--')) opt[a.slice(2)] = argv[++i];
  else throw new Error(`看不懂的参数：${a}`);
}
const DRAWS = Number(opt.draws ?? (opt.quick ? 16 : 500));
const SEED = Number(opt.seed ?? 20261212), WIDTH = Number(opt.width ?? 0.2);
const SPLIT = opt.split ?? '2016-10-21';
const OUT = opt.out ?? `robustness-report-${new Date().toISOString().slice(0, 10)}`;
const ROOT = new URL('../../', import.meta.url);

// 判定用的固定数字（与 docs/robustness-check.md 一致）
export const RULES = Object.freeze({
  neighbourhood: 0.2,     // 邻域 = 取值 ±20%
  cliffPp: 0.05,          // 邻域内回撤比自身差 5pp 以上算断崖
  mddSlackPp: 0.035,      // 标准 2：候选回撤不差于基准 3.5pp
  shiftSlackPp: 0.065,    // 标准 3：改动参数 ±20% 内最差回撤不差于基准 6.5pp
  sharpeSlack: 0.05,      // 标准 4：两半夏普各自不低于基准 0.05 以上
  cagrSlackNoScan: 0.02,  // 标准 1 的后备：改动不在扫描参数里时，年化不低于基准 2pp 以上
  tail: -0.5,             // 标准 5：回撤 < -50% 的比例
});

const baseCfg = opt.settings ? readSettings(opt.settings) : clone(JSON.parse(readFileSync(new URL('tracking/config.json', ROOT), 'utf8')).custom);
let candCfg = null, candValues = {};
if (opt.candidate) candCfg = readSettings(opt.candidate);
if (opt.cfg.length) {
  candCfg ??= clone(baseCfg);
  for (const s of opt.cfg) {
    const at = s.indexOf('='), path = s.slice(0, at).split('.'), value = JSON.parse(s.slice(at + 1));
    let x = candCfg;
    for (const k of path.slice(0, -1)) x = x[k] ??= {};
    x[path.at(-1)] = value;
  }
}
if ((opt['candidate-inputs'] || opt['candidate-gfsi']) && !candCfg) candCfg = clone(baseCfg);
if (opt.set.length) {
  candCfg ??= clone(baseCfg);
  for (const s of opt.set) {
    const [id, v] = s.split('=');
    const k = KNOBS.find(k => k.id === id || k.id === `engine.${id}`);
    if (!k) throw new Error(`没有这个参数：${id}。可用：${KNOBS.map(k => k.id).join(' ')}`);
    candValues[k.id] = Number(v);
  }
}

// ---------- 并行回测 ----------
const N_WORKERS = Number(opt.workers ?? Math.max(1, availableParallelism()));
const workers = Array.from({length: N_WORKERS}, () => new Worker(new URL('./worker.mjs', import.meta.url), {workerData: {split: SPLIT}}));
async function runAll(jobs, label) {
  const out = new Array(jobs.length);
  let next = 0, done = 0;
  const t0 = Date.now();
  await Promise.all(workers.map(w => new Promise(resolve => {
    const feed = () => { if (next >= jobs.length) { w.off('message', on); return resolve(); } const i = next++; w.postMessage({i, ...jobs[i]}); };
    const on = m => {
      out[m.i] = m; done++;
      if (done % 100 === 0 || done === jobs.length) process.stderr.write(`\r${label} ${done}/${jobs.length} ${((Date.now() - t0) / 1000).toFixed(0)}s   `);
      feed();
    };
    w.on('message', on); feed();
  })));
  process.stderr.write('\n');
  const bad = out.filter(m => m.error);
  if (bad.length) console.warn(`${label}: ${bad.length} 次回测出错，例：${bad[0].error}`);
  return out.map(m => m.s ?? null);
}

// 某套设置（cfg + 引擎取值 values）下每个参数的当前值
function currentValues(cfg, values) {
  const v = {};
  for (const k of KNOBS) { const b = k.id in values ? values[k.id] : k.get(cfg); if (b !== undefined) v[k.id] = b; }
  return v;
}
function job(cfg, values, inputs) { const c = clone(cfg); const engine = applyValues(c, values); return {cfg: c, engine, inputs}; }

// ---------- 细扫 + 联合扰动 ----------
async function study(name, cfg, values, inputs) {
  const cur = currentValues(cfg, values);
  const scanKnobs = KNOBS.filter(k => k.id in cur && (!opt.quick || k.id in candValues || ['triangle.days', 'yellow.unlock.tdcThreshold'].includes(k.id)));
  const jobs = [job(cfg, values, inputs)], meta = [null];
  for (const k of scanKnobs) for (const v of grid(k, cur[k.id])) { jobs.push(job(cfg, {...values, [k.id]: v}, inputs)); meta.push({id: k.id, v}); }
  const rand = rng(SEED), draws = [];
  for (let d = 0; d < DRAWS; d++) {
    const vals = {...values};
    for (const k of KNOBS) {
      const b = cur[k.id], u = rand();  // 每个参数都消耗一个随机数，缺规则时抽样也不错位
      if (b === undefined) continue;
      const raw = b * (1 - WIDTH) + 2 * WIDTH * b * u;
      let x = k.int ? Math.round(raw) : raw;
      if (k.min !== undefined) x = Math.max(k.min, x);
      if (k.max !== undefined) x = Math.min(k.max, x);
      vals[k.id] = x; vals[`${k.id}#raw`] = raw;
    }
    draws.push(vals); jobs.push(job(cfg, vals, inputs)); meta.push({draw: d});
  }
  const res = await runAll(jobs, name);
  const base = res[0], scans = {}, mc = [];
  res.slice(1).forEach((s, j) => {
    const m = meta[j + 1];
    if (m.id) (scans[m.id] ??= []).push({v: m.v, s});
    else if (s) mc.push(s);
  });
  const panel = frozenInputs(inputs?.panel).panel;
  return {name, cur, base, scans, mc, inputs: {path: inputs?.panel ?? 'public/custom-inputs.json', gfsi: inputs?.gfsi ?? 'public/gfsi-signals.json', inputHash: panel.meta.inputHash, signalRevision: panel.meta.signalRevision}, draws: draws.map(d => Object.fromEntries(Object.entries(d).filter(([k]) => !k.includes('#'))))};
}

// ---------- 分析 ----------
const within = (v, c, w = RULES.neighbourhood) => Math.abs(v - c) <= Math.abs(c) * w + 1e-9;
function knobReport(st, id) {
  const rows = (st.scans[id] ?? []).filter(r => r.s), c = st.cur[id], b = st.base.full;
  const nb = rows.filter(r => within(r.v, c));
  if (!nb.length) return null;
  const worst = nb.reduce((a, r) => r.s.full.mdd < a.s.full.mdd ? r : a);
  // 往上、往下各自第一个让回撤比自身差 5pp 以上的取值
  const cliffUp = rows.filter(r => r.v > c && r.s.full.mdd < b.mdd - RULES.cliffPp).sort((x, y) => x.v - y.v)[0];
  const cliffDown = rows.filter(r => r.v < c && r.s.full.mdd < b.mdd - RULES.cliffPp).sort((x, y) => y.v - x.v)[0];
  // 规则 R：在细扫网格上选 ±20% 邻域最差回撤最好的取值，并列取邻域平均夏普高的；邻域须完整落在扫描范围内
  const lo = Math.min(...rows.map(r => r.v)), hi = Math.max(...rows.map(r => r.v));
  let best = null;
  for (const r of rows) {
    if (r.v * (1 - RULES.neighbourhood) < lo - 1e-9 || r.v * (1 + RULES.neighbourhood) > hi + 1e-9) continue;
    const n = rows.filter(q => within(q.v, r.v));
    const w = Math.min(...n.map(q => q.s.full.mdd)), sh = n.reduce((a, q) => a + q.s.full.sharpe, 0) / n.length;
    if (!best || w > best.worst + 1e-9 || (Math.abs(w - best.worst) <= 1e-9 && sh > best.sharpe)) best = {v: r.v, worst: w, sharpe: sh};
  }
  return {
    id, label: KNOBS.find(k => k.id === id).label, value: c,
    nbWorstMdd: worst.s.full.mdd, nbWorstAt: worst.v, nbMedianCagr: median(nb.map(r => r.s.full.cagr)), nbMedianSharpe: median(nb.map(r => r.s.full.sharpe)),
    cliff: worst.s.full.mdd < b.mdd - RULES.cliffPp,
    cliffUp: cliffUp && {v: cliffUp.v, mdd: cliffUp.s.full.mdd, dist: cliffUp.v / c - 1},
    cliffDown: cliffDown && {v: cliffDown.v, mdd: cliffDown.s.full.mdd, dist: cliffDown.v / c - 1},
    ruleR: best,
  };
}
function mcReport(st) {
  const m = st.mc.map(s => s.full.mdd);
  return {n: st.mc.length, cagr: median(st.mc.map(s => s.full.cagr)), sharpe: median(st.mc.map(s => s.full.sharpe)), mdd: median(m),
    tail: m.filter(x => x < RULES.tail).length / m.length};
}

// ---------- 主流程 ----------
const t0 = Date.now();
const baseInputs = {panel: opt.inputs, gfsi: opt.gfsi};
const baseline = await study('基准', baseCfg, {}, baseInputs);
const candidate = candCfg ? await study('候选', candCfg, candValues, {panel: opt['candidate-inputs'] ?? opt.inputs, gfsi: opt['candidate-gfsi'] ?? opt.gfsi}) : null;
await Promise.all(workers.map(w => w.terminate()));

const knobIds = KNOBS.map(k => k.id).filter(id => id in baseline.cur);
const bKnobs = knobIds.map(id => knobReport(baseline, id)).filter(Boolean);
const bMc = mcReport(baseline);
let verdict = null, cKnobs = null, cMc = null;
if (candidate) {
  cKnobs = knobIds.map(id => knobReport(candidate, id)).filter(Boolean);
  cMc = mcReport(candidate);
  const changed = knobIds.filter(id => candidate.cur[id] !== baseline.cur[id]);
  const B = baseline.base, C = candidate.base;
  const scanned = changed.filter(id => bKnobs.find(k => k.id === id));
  const need1 = scanned.length ? Math.max(...scanned.map(id => bKnobs.find(k => k.id === id).nbMedianCagr)) : B.full.cagr - RULES.cagrSlackNoScan;
  const shiftWorst = changed.map(id => cKnobs.find(k => k.id === id)).filter(Boolean);
  const newCliffs = cKnobs.filter(k => { const b = bKnobs.find(x => x.id === k.id); return b && k.nbWorstMdd < b.nbWorstMdd - 1e-9 && k.cliff; });
  const crit = [
    {n: 1, name: '全样本年化不低于原参数 ±20% 邻域的年化中位数', ok: C.full.cagr >= need1 - 1e-9, detail: `${pct(C.full.cagr)} vs ${pct(need1)}${scanned.length ? '' : '（改动不在扫描参数里：基准 −2pp）'}`},
    {n: 2, name: '全样本回撤不差于基准 3.5pp', ok: C.full.mdd >= B.full.mdd - RULES.mddSlackPp - 1e-9, detail: `${pct(C.full.mdd)} vs 底线 ${pct(B.full.mdd - RULES.mddSlackPp)}`},
    {n: 3, name: '改动参数各自挪 ±20%，最差回撤不差于基准 6.5pp；其他参数不出现新断崖', ok: shiftWorst.every(k => k.nbWorstMdd >= B.full.mdd - RULES.shiftSlackPp - 1e-9) && !newCliffs.length,
      detail: shiftWorst.map(k => `${k.label} ${k.value}: 最差 ${pct(k.nbWorstMdd)}（在 ${k.nbWorstAt}）`).join('；') + `；底线 ${pct(B.full.mdd - RULES.shiftSlackPp)}` + (newCliffs.length ? `；新断崖：${newCliffs.map(k => k.label).join('、')}` : '')},
    {n: 4, name: '前后两半夏普各自不低于基准 0.05 以上', ok: C.A.sharpe >= B.A.sharpe - RULES.sharpeSlack - 1e-9 && C.B.sharpe >= B.B.sharpe - RULES.sharpeSlack - 1e-9,
      detail: `前半 ${C.A.sharpe.toFixed(3)} vs ${B.A.sharpe.toFixed(3)}，后半 ${C.B.sharpe.toFixed(3)} vs ${B.B.sharpe.toFixed(3)}`},
    {n: 5, name: `联合扰动：回撤 < −50% 的比例不高于基准，夏普中位数不低于基准`, ok: cMc.tail <= bMc.tail + 1e-9 && cMc.sharpe >= bMc.sharpe - 1e-9,
      detail: `${pct(cMc.tail)} vs ${pct(bMc.tail)}；${cMc.sharpe.toFixed(3)} vs ${bMc.sharpe.toFixed(3)}`},
  ];
  verdict = {changed: changed.map(id => ({id, from: baseline.cur[id], to: candidate.cur[id]})), criteria: crit, pass: crit.every(c => c.ok)};
}

// ---------- 输出 ----------
const f = s => `${pct(s.cagr)} / ${pct(s.mdd)} / ${s.sharpe.toFixed(3)}`;
const L = [];
L.push(`# 鲁棒性检验报告`, '', `生成于 ${new Date().toISOString()}，用时 ${((Date.now() - t0) / 60000).toFixed(1)} 分钟。规则见 docs/robustness-check.md。`, '');
L.push(`联合扰动 ±${WIDTH * 100}%，${DRAWS} 次，种子 ${SEED}；前后两半分界 ${SPLIT}。${opt.quick ? '**快速模式：只扫少数参数、抽样很少，结果不能用来下结论。**' : ''}`, '');
const block = (st, ks, mc) => {
  L.push(`## ${st.name}`, '', `历史信号输入：${st.inputs.path}（版本 ${st.inputs.signalRevision}，哈希 ${st.inputs.inputHash.slice(0, 12)}）；GFSI 底部信号：${st.inputs.gfsi}`, '', `全样本 ${f(st.base.full)}（年化 / 最大回撤 / 夏普），最大回撤区间 ${st.base.full.mddWindow.join(' → ')}`, '',
    `前半 ${f(st.base.A)}；后半 ${f(st.base.B)}`, '',
    `联合扰动：年化中位数 ${pct(mc.cagr)}，夏普中位数 ${mc.sharpe.toFixed(3)}，回撤中位数 ${pct(mc.mdd)}，回撤 < −50% 的比例 ${pct(mc.tail)}（${mc.n} 次）`, '');
  const cl = ks.filter(k => k.cliff);
  L.push(`### 孤锋（±20% 内回撤比现值差 5pp 以上）：${cl.length} 个`, '');
  if (cl.length) {
    L.push('| 参数 | 现值 | ±20% 内最差回撤（在哪） | 往上的断崖 | 往下的断崖 | 规则 R 建议值 |', '|---|---|---|---|---|---|');
    for (const k of cl) L.push(`| ${k.label} | ${k.value} | ${pct(k.nbWorstMdd)}（${k.nbWorstAt}） | ${k.cliffUp ? `${k.cliffUp.v}（+${pct(k.cliffUp.dist, 0)}，${pct(k.cliffUp.mdd)}）` : '—'} | ${k.cliffDown ? `${k.cliffDown.v}（${pct(k.cliffDown.dist, 0)}，${pct(k.cliffDown.mdd)}）` : '—'} | ${k.ruleR ? `${k.ruleR.v}（邻域最差 ${pct(k.ruleR.worst)}）` : '扫描范围不够'} |`);
    L.push('');
  }
  L.push('<details><summary>全部参数</summary>', '', '| 参数 | 现值 | ±20% 内最差回撤 | ±20% 内年化中位数 | ±20% 内夏普中位数 |', '|---|---|---|---|---|');
  for (const k of ks) L.push(`| ${k.label} | ${k.value} | ${pct(k.nbWorstMdd)} | ${pct(k.nbMedianCagr)} | ${k.nbMedianSharpe.toFixed(3)} |`);
  L.push('', '</details>', '');
};
block(baseline, bKnobs, bMc);
if (candidate) {
  block(candidate, cKnobs, cMc);
  if (baseline.inputs.inputHash !== candidate.inputs.inputHash || baseline.inputs.gfsi !== candidate.inputs.gfsi)
    L.push('**基准和候选用的历史信号输入不同：下面的差异同时包含数据变化和参数变化，不只是参数改动的效果。**', '');
  const cfgChanges = opt.cfg.length ? `；设置：${opt.cfg.join('、')}` : '';
  L.push(`## 判定：${verdict.pass ? '通过' : '不通过'}`, '', `改动：${verdict.changed.map(c => `${KNOBS.find(k => k.id === c.id).label} ${c.from} → ${c.to}`).join('；') || '（扫描参数之外的改动）'}${cfgChanges}`, '',
    '| # | 标准 | 结果 | 数字 |', '|---|---|---|---|');
  for (const c of verdict.criteria) L.push(`| ${c.n} | ${c.name} | ${c.ok ? '过' : '**不过**'} | ${c.detail} |`);
  L.push('', '提醒：标准 5 的改善常常只是因为扰动范围不再碰到断崖——这是挪开参数的目的，但不是"以后会赚更多"的证据。', '');
}
mkdirSync(OUT, {recursive: true});
writeFileSync(`${OUT}/report.md`, L.join('\n'));
writeFileSync(`${OUT}/results.json`, JSON.stringify({options: {draws: DRAWS, seed: SEED, width: WIDTH, split: SPLIT, quick: !!opt.quick, rules: RULES},
  baseline: {...baseline, knobs: bKnobs, mcSummary: bMc}, candidate: candidate && {...candidate, knobs: cKnobs, mcSummary: cMc}, verdict}));
console.log(L.join('\n'));
console.log(`\n已写入 ${OUT}/report.md 和 results.json`);
