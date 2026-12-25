// 固定的鲁棒性检验。规则见 docs/robustness-check.md，改规则先改文档。
//
//   只看基准（找孤锋）：
//     node scripts/robustness/check.mjs [--settings 导出的设置.json]
//   检验一个改动（基准 vs 候选，按六条标准判通过）。加规则、改结构要先用 --goal 申报目标：加收益（看夏普）或 减风险（看回撤）；
//   同一个想法试到第几版用 --tries 报，错位对照的门槛按它收紧：
//     node scripts/robustness/check.mjs --settings 基准.json --candidate 候选.json --goal 加收益 --tries 2
//   只挪参数不用申报目标，但只有在离开断崖时才能通过：
//     node scripts/robustness/check.mjs [--settings 基准.json] --set triangle.days=34 --set yellow.unlock.tdcThreshold=53
//   设置里的其他开关用 --cfg 改（值按 JSON 读），如 --cfg momentum.lookbackVote=true
//   基准和候选可用不同的历史信号输入：--inputs 旧输入.json --candidate-inputs 新输入.json（默认都用 public/custom-inputs.json）
//   GFSI 底部信号也可分开给：--gfsi 基准.json --candidate-gfsi 候选.json（默认都用 public/gfsi-signals.json）
//
// 其他参数：--draws 2000 --shifts 400 --seed 20261212 --width 0.2 --scan 0.2 --split 2016-10-21 --out 目录 --workers N --quick --no-cache
// --scan 0.5 把逐个挪参数的范围放宽到 ±50%：看更远处的断崖、算规则 R 建议值时用，不影响判定。
// 细扫和联合扰动的结果存在 .runtime/robustness-cache/（不进 git）；设置、数据、引擎、脚本、抽样都没变时直接读，--no-cache 强制重算。
// 不给 --settings 时用 tracking/config.json 里正在跟踪的配置。
import {Worker} from 'node:worker_threads';
import {availableParallelism} from 'node:os';
import {readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync, renameSync, rmSync, statSync, utimesSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {readSettings, clone, median, pct, frozenInputs, quantile, sameRisk, newSignals, loadEngine, run, pack, episodes, stressed, fingerprint} from './lib.mjs';
import {KNOBS, applyValues, grid, jointDraws} from './knobs.mjs';

// ---------- 参数 ----------
const argv = process.argv.slice(2), opt = {set: [], cfg: []};
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--quick') opt.quick = true;
  else if (a === '--no-cache') opt.noCache = true;
  else if (a === '--set') opt.set.push(argv[++i]);
  else if (a === '--cfg') opt.cfg.push(argv[++i]);
  else if (a.startsWith('--')) opt[a.slice(2)] = argv[++i];
  else throw new Error(`看不懂的参数：${a}`);
}
const DRAWS = Number(opt.draws ?? (opt.quick ? 16 : 2000));
const SEED = Number(opt.seed ?? 20261212), WIDTH = Number(opt.width ?? 0.2), SCAN = Number(opt.scan ?? 0.2);
const GOALS = {加收益: ['sharpe', '夏普'], 减风险: ['mdd', '回撤']}, TRIES = Number(opt.tries ?? 1);
const SPLIT = opt.split ?? '2016-10-21';
const OUT = opt.out ?? `robustness-report-${new Date().toISOString().slice(0, 10)}`;
const ROOT = new URL('../../', import.meta.url);

// 判定用的固定数字（与 docs/robustness-check.md 一致）
export const RULES = Object.freeze({
  neighbourhood: 0.2,     // 邻域 = 取值 ±20%
  cliffPp: 0.05,          // 邻域内回撤比自身差 5pp 以上算断崖
  scales: Object.freeze([0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.4, 1.5]),  // 标准 1：缩放候选用的倍数
  mddSlackPp: 0.035,      // 标准 2：候选回撤不差于基准、也不差于固定参照版本 3.5pp
  reference: 'tracking/registrations/custom-exeter-14.json',  // 标准 2 的固定参照版本（取登记时的回撤，不重算）
  shiftSlackPp: 0.065,    // 标准 3：改动参数和新规则的参数 ±20% 内最差回撤不差于基准 6.5pp
  cliffDeeperPp: 0.01,    // 标准 3：基准原有的断崖加深 1pp 以上才算新断崖
  sharpeSlack: 0.05,      // 标准 4：只挪参数时，两半夏普各自不低于基准 0.05 以上
  tail: -0.5, tailCap: 0.05,  // 标准 5：联合扰动里回撤 < -50% 的比例不超过 5%
  placeboP: 0.05,         // 标准 6：错位对照 p ≤ 0.05 ÷ 试过的版数
});

if (!(SCAN >= RULES.neighbourhood && SCAN <= 0.5)) throw new Error('--scan 要在 0.2 到 0.5 之间：标准 3 要用到 ±20%。');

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

// 改动属于哪一类：只挪参数，还是加规则 / 改结构。两边都有的参数归一后设置相同，就是只挪参数。
let tweak = false, signals = [], goal = null;
if (candCfg) {
  const norm = c => { const x = clone(c); delete x.name; for (const k of KNOBS) if (k.kind === 'cfg' && k.get(baseCfg) !== undefined && k.get(candCfg) !== undefined) k.set(x, 0); return JSON.stringify(x, (_, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a < b ? -1 : 1)) : v); };
  const sameInputs = (opt['candidate-inputs'] ?? opt.inputs) === opt.inputs && (opt['candidate-gfsi'] ?? opt.gfsi) === opt.gfsi;
  tweak = sameInputs && norm(baseCfg) === norm(candCfg);
  signals = newSignals(baseCfg, candCfg);
  if (!Number.isInteger(TRIES) || TRIES < 1) throw new Error('--tries 要是不小于 1 的整数：同一个想法这是第几版。');
  if (!tweak) {
    goal = GOALS[opt.goal];
    if (!goal) throw new Error('加规则、改结构要先申报目标：--goal 加收益 或 --goal 减风险。');
  }
}
// 错位次数至少够门槛用：最小的 p 是 1 ÷（次数 + 1）
const SHIFTS = Math.max(Number(opt.shifts ?? (opt.quick ? 19 : 400)), opt.quick ? 0 : 40 * TRIES);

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
  return out.map(m => m.s ? {...m.s, k: m.k} : null);
}

// 某套设置（cfg + 引擎取值 values）下每个参数的当前值
function currentValues(cfg, values) {
  const v = {};
  for (const k of KNOBS) { const b = k.id in values ? values[k.id] : k.get(cfg); if (b !== undefined) v[k.id] = b; }
  return v;
}
function job(cfg, values, inputs) { const c = clone(cfg); const engine = applyValues(c, values); return {cfg: c, engine, inputs}; }

// ---------- 结果缓存 ----------
const CACHE = fileURLToPath(new URL('.runtime/robustness-cache/', ROOT)), CACHE_KEEP = 20;
function readCache(key) {
  const file = `${CACHE}${key}.json`;
  if (opt.noCache || !existsSync(file)) return null;
  try { const x = JSON.parse(readFileSync(file, 'utf8')); utimesSync(file, new Date(), new Date()); return x; }
  catch { return null; }  // 文件坏了就重算
}
function writeCache(key, x) {
  mkdirSync(CACHE, {recursive: true});
  const file = `${CACHE}${key}.json`;
  writeFileSync(`${file}.${process.pid}.tmp`, JSON.stringify({savedAt: new Date().toISOString(), ...x})); renameSync(`${file}.${process.pid}.tmp`, file);
  // 只留最近用过的几份
  const old = readdirSync(CACHE).filter(f => /^[0-9a-f]{64}\.json$/.test(f)).map(f => ({f, t: statSync(CACHE + f).mtimeMs})).sort((a, b) => b.t - a.t).slice(CACHE_KEEP);
  for (const {f} of old) rmSync(CACHE + f, {force: true});
}

// ---------- 细扫 + 联合扰动 ----------
async function study(name, cfg, values, inputs) {
  const cur = currentValues(cfg, values);
  const scanKnobs = KNOBS.filter(k => k.id in cur && (!opt.quick || k.id in candValues || ['triangle.days', 'yellow.unlock.tdcThreshold'].includes(k.id) || (candCfg && k.get(baseCfg) === undefined && k.get(candCfg) !== undefined)));
  const panel = frozenInputs(inputs?.panel).panel;
  const info = {path: inputs?.panel ?? 'public/custom-inputs.json', gfsi: inputs?.gfsi ?? 'public/gfsi-signals.json', inputHash: panel.meta.inputHash, signalRevision: panel.meta.signalRevision};
  const {name: _, ...rules} = cfg;  // 设置的名字不影响结果
  const key = fingerprint(inputs, {cfg: rules, values, scan: scanKnobs.map(k => k.id), SCAN, DRAWS, SEED, WIDTH, SPLIT});
  const hit = readCache(key);
  if (hit) {
    process.stderr.write(`${name}：设置、数据和脚本都没变，直接用 ${hit.savedAt} 存下的结果\n`);
    return {name, cur, base: hit.base, scans: hit.scans, mc: hit.mc, inputs: info, draws: hit.draws, cached: hit.savedAt};
  }
  const jobs = [job(cfg, values, inputs)], meta = [null];
  for (const k of scanKnobs) for (const v of grid(k, cur[k.id], SCAN)) { jobs.push(job(cfg, {...values, [k.id]: v}, inputs)); meta.push({id: k.id, v}); }
  const draws = jointDraws(cur, values, DRAWS, SEED, WIDTH);
  draws.forEach((vals, d) => { jobs.push({...job(cfg, vals, inputs), scales: RULES.scales}); meta.push({draw: d}); });
  const res = await runAll(jobs, name);
  if (!res[0]) throw new Error(`${name}的现行设置跑不出来，见上面的报错。`);
  const base = res[0], scans = {}, mc = [];
  res.slice(1).forEach((s, j) => {
    const m = meta[j + 1];
    if (m.id) (scans[m.id] ??= []).push({v: m.v, s});
    else if (s) mc.push(s);
  });
  const used = draws.map(d => Object.fromEntries(Object.entries(d).filter(([k]) => !k.includes('#'))));
  if (res.every(Boolean)) writeCache(key, {base, scans, mc, draws: used});  // 有回测出错就不存
  return {name, cur, base, scans, mc, inputs: info, draws: used};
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
    worst5: quantile(m, 0.05), tail: m.filter(x => x < RULES.tail).length / m.length};
}

// ---------- 主流程 ----------
const t0 = Date.now();
const baseInputs = {panel: opt.inputs, gfsi: opt.gfsi};
const baseline = await study('基准', baseCfg, {}, baseInputs);
const candInputs = {panel: opt['candidate-inputs'] ?? opt.inputs, gfsi: opt['candidate-gfsi'] ?? opt.gfsi};
const candidate = candCfg ? await study('候选', candCfg, candValues, candInputs) : null;
// 错位对照：只把候选新启用的信号整体错开，看真实日期排在哪
let placebo = null;
if (candidate && signals.length && !tweak) {
  const dates = frozenInputs(candidate.inputs.path === 'public/custom-inputs.json' ? undefined : candidate.inputs.path).panel.dates.filter(d => d >= candCfg.start && d <= (candCfg.end ?? '9999')), n = dates.length;
  const jobs = Array.from({length: SHIFTS}, (_, i) => ({...job(candCfg, candValues, candInputs), shift: {keys: signals, k: Math.round(n * (0.03 + 0.94 * i / Math.max(1, SHIFTS - 1)))}}));
  const v = (await runAll(jobs, '错位对照')).filter(Boolean).map(s => s.full[goal[0]]), real = candidate.base.full[goal[0]];
  if (v.length < SHIFTS) throw new Error(`错位对照有 ${SHIFTS - v.length} 次跑不出来，不能判定。`);
  placebo = {keys: signals, n: v.length, real, median: median(v), best: Math.max(...v), p: (1 + v.filter(x => x >= real - 1e-12).length) / (v.length + 1), limit: RULES.placeboP / TRIES};
}
await Promise.all(workers.map(w => w.terminate()));

const f3 = x => x.toFixed(3), sg = (x, d = 1) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(d)}`;
const idsOf = st => KNOBS.map(k => k.id).filter(id => id in st.cur);
const bKnobs = idsOf(baseline).map(id => knobReport(baseline, id)).filter(Boolean);
const bMc = mcReport(baseline);
let verdict = null, cKnobs = null, cMc = null, extra = null;
if (candidate) {
  cKnobs = idsOf(candidate).map(id => knobReport(candidate, id)).filter(Boolean);
  cMc = mcReport(candidate);
  const added = idsOf(candidate).filter(id => !(id in baseline.cur));
  const changed = idsOf(candidate).filter(id => id in baseline.cur && candidate.cur[id] !== baseline.cur[id]);
  const B = baseline.base, C = candidate.base, bk = id => bKnobs.find(k => k.id === id), ck = id => cKnobs.find(k => k.id === id);
  const risk = sameRisk(baseline.mc.map(s => s.k), candidate.mc.map(s => s.k), RULES.scales);
  const refMdd = JSON.parse(readFileSync(new URL(RULES.reference, ROOT), 'utf8')).currentBacktest.metrics.mdd;
  const floor2 = Math.max(B.full.mdd, refMdd) - RULES.mddSlackPp, floor3 = B.full.mdd - RULES.shiftSlackPp;
  // 改过的参数和新规则自己的参数都要挪一遍；其他参数只看有没有新断崖
  const own = [...changed, ...added], ownKnobs = own.map(ck).filter(Boolean);
  const newCliffs = cKnobs.filter(k => !own.includes(k.id) && k.cliff && (!bk(k.id).cliff || k.nbWorstMdd < bk(k.id).nbWorstMdd - RULES.cliffDeeperPp));
  const g = goal?.[0], half = s => g === 'mdd' ? pct(s.mdd) : f3(s.sharpe);
  const left = changed.filter(id => bk(id)?.cliff && ck(id) && !ck(id).cliff), into = changed.filter(id => ck(id)?.cliff);
  const crit = [
    {n: 1, name: '同风险年化：缩放到与基准同样的最差 5% 回撤后，联合扰动的年化中位数更高', ok: risk.gain !== null && risk.gain > 1e-9,
      detail: risk.gain === null ? `缩到 ×${RULES.scales[0]} 仍比基准的 ${pct(risk.risk)} 深` : `${pct(risk.cagr)} vs ${pct(risk.base)}（${sg(risk.gain)}pp，候选 ×${risk.scale.toFixed(2)}，最差 5% 回撤 ${pct(risk.risk)}）`},
    {n: 2, name: '全样本回撤不差于基准、也不差于固定参照版本（设置 14）3.5pp', ok: C.full.mdd >= floor2 - 1e-9, detail: `${pct(C.full.mdd)} vs 底线 ${pct(floor2)}（基准 ${pct(B.full.mdd)}，参照 ${pct(refMdd)}）`},
    {n: 3, name: '改动的参数和新规则的参数各自挪 ±20%，最差回撤不差于基准 6.5pp；其他参数不出现新断崖', ok: ownKnobs.every(k => k.nbWorstMdd >= floor3 - 1e-9) && !newCliffs.length,
      detail: [...ownKnobs.map(k => `${k.label} ${k.value}: 最差 ${pct(k.nbWorstMdd)}（在 ${k.nbWorstAt}）`), `底线 ${pct(floor3)}`, ...(newCliffs.length ? [`新断崖：${newCliffs.map(k => k.label).join('、')}`] : [])].join('；')},
    tweak
      ? {n: 4, name: '只挪参数：前后两半夏普各自不低于基准 0.05 以上', ok: C.A.sharpe >= B.A.sharpe - RULES.sharpeSlack - 1e-9 && C.B.sharpe >= B.B.sharpe - RULES.sharpeSlack - 1e-9, detail: `前半 ${f3(C.A.sharpe)} vs ${f3(B.A.sharpe)}，后半 ${f3(C.B.sharpe)} vs ${f3(B.B.sharpe)}`}
      : {n: 4, name: `申报的目标（${opt.goal}，看${goal[1]}）在前后两半都变好`, ok: C.A[g] > B.A[g] + 1e-9 && C.B[g] > B.B[g] + 1e-9, detail: `前半 ${half(C.A)} vs ${half(B.A)}，后半 ${half(C.B)} vs ${half(B.B)}`},
    {n: 5, name: '整套策略的上限：联合扰动里回撤 < −50% 的比例不超过 5%', ok: cMc.tail <= RULES.tailCap + 1e-9, detail: `${pct(cMc.tail)}（基准 ${pct(bMc.tail)}）`},
    tweak
      ? {n: 6, name: '只挪参数：必须是为了离开断崖（基准在断崖边，候选不在）', ok: left.length > 0 && !into.length, detail: `离开断崖：${left.map(id => ck(id).label).join('、') || '无'}${into.length ? `；挪后仍在断崖边：${into.map(id => ck(id).label).join('、')}` : ''}`}
      : placebo
        ? {n: 6, name: `错位对照：真实日期好过随机错开的日期（p ≤ 0.05 ÷ 试过 ${TRIES} 版）`, ok: placebo.p <= placebo.limit + 1e-12, detail: `p = ${placebo.p.toFixed(4)} vs ${placebo.limit.toFixed(4)}；${goal[1]} ${g === 'mdd' ? pct(placebo.real) : f3(placebo.real)}，错开 ${placebo.n} 次的中位 ${g === 'mdd' ? pct(placebo.median) : f3(placebo.median)}`}
        : {n: 6, name: '错位对照', ok: null, detail: '候选没有新启用带日期的信号，自动对照做不了；要采用，得另外说明凭什么相信它不是碰巧'},
  ];
  verdict = {type: tweak ? '只挪参数' : '加规则或改结构', goal: opt.goal ?? null, tries: TRIES, added, changed: changed.map(id => ({id, from: baseline.cur[id], to: candidate.cur[id]})), sameRisk: risk, placebo, criteria: crit, pass: crit.every(c => c.ok !== false)};
  // 参考项，不判通过
  const jb = job(baseCfg, {}, baseInputs), jc = job(candCfg, candValues, candInputs), full = j => pack(run(loadEngine(j.engine), j.cfg, {}, j.inputs));
  const ep = episodes(full(jc), full(jb));
  extra = {events: {n: ep.n, pos: ep.pos, tot: ep.tot, t: ep.t, drop1: ep.drop1, drop3: ep.drop3, top: ep.top}, stress: {base: stressed(jb.cfg, jb.engine, jb.inputs), cand: stressed(jc.cfg, jc.engine, jc.inputs)}};
}

// ---------- 输出 ----------
const f = s => `${pct(s.cagr)} / ${pct(s.mdd)} / ${s.sharpe.toFixed(3)}`;
const L = [];
L.push(`# 鲁棒性检验报告`, '', `生成于 ${new Date().toISOString()}，用时 ${((Date.now() - t0) / 60000).toFixed(1)} 分钟。规则见 docs/robustness-check.md。`, '');
L.push(`联合扰动 ±${WIDTH * 100}%，${DRAWS} 次，种子 ${SEED}${placebo ? `；错位对照 ${placebo.n} 次` : ''}；前后两半分界 ${SPLIT}。${opt.quick ? '**快速模式：只扫少数参数、抽样很少，结果不能用来下结论。**' : ''}`, '');
const block = (st, ks, mc) => {
  L.push(`## ${st.name}`, '', `历史信号输入：${st.inputs.path}（版本 ${st.inputs.signalRevision}，哈希 ${st.inputs.inputHash.slice(0, 12)}）；GFSI 底部信号：${st.inputs.gfsi}${st.cached ? `。细扫和联合扰动用的是 ${st.cached} 存下的结果` : ''}`, '', `全样本 ${f(st.base.full)}（年化 / 最大回撤 / 夏普），最大回撤区间 ${st.base.full.mddWindow.join(' → ')}`, '',
    `前半 ${f(st.base.A)}；后半 ${f(st.base.B)}`, '',
    `联合扰动：年化中位数 ${pct(mc.cagr)}，夏普中位数 ${mc.sharpe.toFixed(3)}，回撤中位数 ${pct(mc.mdd)}，最差 5% 回撤 ${pct(mc.worst5)}，回撤 < −50% 的比例 ${pct(mc.tail)}（${mc.n} 次）`, '');
  const cl = ks.filter(k => k.cliff);
  L.push(`### 孤锋（±20% 内回撤比现值差 5pp 以上）：${cl.length} 个`, '');
  if (cl.length) {
    L.push('| 参数 | 现值 | ±20% 内最差回撤（在哪） | 往上的断崖 | 往下的断崖 | 规则 R 建议值 |', '|---|---|---|---|---|---|');
    for (const k of cl) L.push(`| ${k.label} | ${k.value} | ${pct(k.nbWorstMdd)}（${k.nbWorstAt}） | ${k.cliffUp ? `${k.cliffUp.v}（+${pct(k.cliffUp.dist, 0)}，${pct(k.cliffUp.mdd)}）` : '—'} | ${k.cliffDown ? `${k.cliffDown.v}（${pct(k.cliffDown.dist, 0)}，${pct(k.cliffDown.mdd)}）` : '—'} | ${k.ruleR ? `${k.ruleR.v}（邻域最差 ${pct(k.ruleR.worst)}）` : '要加 --scan 0.5'} |`);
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
  L.push(`## 判定：${verdict.pass ? '通过' : '不通过'}`, '', `改动：${verdict.changed.map(c => `${KNOBS.find(k => k.id === c.id).label} ${c.from} → ${c.to}`).join('；') || '（扫描参数之外的改动）'}${verdict.added.length ? `；新规则的参数：${verdict.added.map(id => `${KNOBS.find(k => k.id === id).label} ${candidate.cur[id]}`).join('、')}` : ''}${cfgChanges}。类型：${verdict.type}${goal ? `；申报目标：${opt.goal}` : ''}；第 ${TRIES} 版。`, '',
    '| # | 标准 | 结果 | 数字 |', '|---|---|---|---|');
  for (const c of verdict.criteria) L.push(`| ${c.n} | ${c.name} | ${c.ok === null ? '不适用' : c.ok ? '过' : '**不过**'} | ${c.detail} |`);
  const e = extra.events, S = extra.stress, m = x => `${pct(x.cagr)} / ${pct(x.mdd)} / ${f3(x.sharpe)}`;
  L.push('', '不过就不上；破例要在提交说明里写理由。数据或代码修错不用这六条判，见规则文档。', '', '### 参考（不判通过）', '',
    `- 按事件：改动造成 ${e.n} 次不同的持仓，${e.pos} 次赚；多出的对数收益 ${sg(e.tot / 100, 2)}，去掉最好 1 次 ${sg(e.drop1 / 100, 2)}，最好 3 次 ${sg(e.drop3 / 100, 2)}${e.n > 2 ? `，t = ${e.t.toFixed(2)}` : ''}。${goal?.[0] === 'mdd' ? '减风险的规则看回撤，不看这一行。' : '去掉最好 3 次 ≤ 0，说明靠一两次撑着。'}`,
    `- 晚一天成交、成本翻倍：候选 ${m(S.cand)}，基准 ${m(S.base)}；夏普差 ${(S.cand.sharpe - S.base.sharpe).toFixed(3)}，回撤差 ${sg(S.cand.mdd - S.base.mdd)}pp。`, '',
    `登记到 docs/robustness-log.md 的一行：`, '', '```', `| ${new Date().toISOString().slice(0, 10)} | （想法） | ${TRIES} | ${verdict.type}${goal ? `，${opt.goal}` : ''} | ${verdict.pass ? '通过' : `不过：${verdict.criteria.filter(c => c.ok === false).map(c => c.n).join('、')}`} | （采用与否、理由） |`, '```', '');
}
mkdirSync(OUT, {recursive: true});
writeFileSync(`${OUT}/report.md`, L.join('\n'));
writeFileSync(`${OUT}/results.json`, JSON.stringify({options: {draws: DRAWS, seed: SEED, width: WIDTH, scan: SCAN, split: SPLIT, quick: !!opt.quick, rules: RULES},
  baseline: {...baseline, knobs: bKnobs, mcSummary: bMc}, candidate: candidate && {...candidate, knobs: cKnobs, mcSummary: cMc}, verdict, extra}));
console.log(L.join('\n'));
console.log(`\n已写入 ${OUT}/report.md 和 results.json`);
