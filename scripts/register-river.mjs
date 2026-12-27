// 把 Exeter-River 登记为与 Exeter 并行跟踪的策略。
//   node scripts/register-river.mjs --at 2026-12-25T12:00:00Z [--dry-run]
//
// 配置 = Exeter 当前登记配置 + 16 套信号参数平均（public/river-sets.json）+ 仓位系数 0.85 + 再平衡带 10 个百分点；
// GFSI 的底和顶 16 套都用 GFSI 仓库发布的（ensemble.gfsi），受伤做空看的财报季灯 16 套也看同一份读数。先登记 Exeter，再跑这个。
// 两个策略都不用加速灯；Exeter 不做空，受伤做空 1 倍只有 River 有。替换 2026-12-26 登记的 custom-exeter-river-season：旧版归档，净值点保留不动。
// 起点与 Exeter 相同：样本外检验以 2026-10-22 = 1 续算；账本从 Exeter 回放起点那天的回测持仓接续，
// 之后每个已记录收盘都用 Exeter 当时的行情证据和信号日重放。登记以前的点全部标为回放。
import {readFile, writeFile, mkdir, readdir, rename} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {registerParallelStrategy, configDigest} from '../lib/custom-registration.js';
import {advanceLedger, queueTargets, publicLedger} from '../lib/forward-ledger.js';
import {validationHistory} from '../lib/validation-history.js';
import {riverSets, validateRiverAsset} from './river-signals.mjs';
import '../public/custom-backtest.js';

const C = globalThis.CustomBacktest, ID = 'custom-exeter-river-hurt', REPLACES = 'custom-exeter-river-season', NAME = 'Exeter-River';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = async p => JSON.parse(await readFile(resolve(root, p), 'utf8'));
const save = async (p, text) => {const full = resolve(root, p); await mkdir(dirname(full), {recursive: true}); await writeFile(full + '.tmp', text); await rename(full + '.tmp', full);};
const argv = process.argv.slice(2), at = argv[argv.indexOf('--at') + 1], dry = argv.includes('--dry-run');
if (!argv.includes('--at') || !Number.isFinite(Date.parse(at))) throw new Error('缺少参数 --at（登记时间，UTC）');

const [config, previous, panel, live, rates, gfsi, bb, revision, breadth, river] = await Promise.all([
  'tracking/config.json', 'tracking/state.json', 'public/custom-inputs.json', 'public/daily-live.json', 'public/dgs30.json', 'public/gfsi-signals.json',
  'public/bb-oas.json', 'public/revision-zero.json', 'public/breadth-signals.json', 'public/river-signals.json'].map(read));
validateRiverAsset(river, await riverSets());
const exeter = previous.strategies.find(s => s.id === config.customId && !s.archivedAt), start = exeter.replay?.start ?? exeter.points[0].date;
const custom = {...structuredClone(config.custom), name: NAME, band: .1, ensemble: {id: river.id, scale: .85, gfsi: 'published'}};
const own = {rev_accel: {action: 'ignore'}, season: {action: 'ignore'}, season_hurt: {action: 'short', value: 1}};
custom.rules = custom.rules.map(r => ({...r, ...own[r.id]}));
if (Object.keys(own).some(id => !custom.rules.some(r => r.id === id))) throw new Error('Exeter 的配置里缺少 River 要单独设置的规则，停止登记。');

// Site inputs, exactly as the browser and the validation series build them.
const inputsFor = cfg => C.extendInputs(panel, live.customHistory, rates, live.vixTermRelease, cfg, gfsi, bb, revision, breadth, river);
const targetsFor = (cfg, version) => {
  const inputs = inputsFor(cfg), end = inputs.dates.indexOf(inputs.signalThrough ?? inputs.meta.end);
  const list = C.targetSeries(inputs, C.validate({...cfg, end: inputs.meta.end}, inputs), end, true);
  return date => {
    const t = inputs.dates.indexOf(date);
    if (t < 0 || t > end) throw new Error('缺少信号日 ' + date);
    return C.publishedTarget(inputs, t, list[t], version);
  };
};
// The same path must reproduce the target Exeter has already recorded.
const recorded = exeter.pending, check = targetsFor(config.custom, exeter.configVersion)(recorded.signalDate);
if (Object.keys({...check.weights, ...recorded.weights}).some(s => Math.abs((check.weights[s] ?? 0) - (recorded.weights[s] ?? 0)) > 1e-9)) throw new Error('未能复现 Exeter 已登记的目标，停止登记。');

const {state, config: next, audit} = registerParallelStrategy(previous, config, custom, {id: ID, startDate: at.slice(0, 10), registeredAt: at, basedOn: exeter.id, replaces: REPLACES});
const strategy = state.strategies.at(-1), targetAt = targetsFor(custom, strategy.configVersion);
const source = inputsFor(custom), backtest = C.run(source, {...custom, end: source.meta.end});
const {points} = backtest.details, base = points[panel.meta.end].nav, seed = points[start];

const evidenceByHash = new Map();
for (const file of await readdir(resolve(root, 'tracking/evidence'))) {
  if (!file.endsWith('.json')) continue;
  const raw = await readFile(resolve(root, 'tracking/evidence', file));
  evidenceByHash.set(createHash('sha256').update(raw).digest('hex'), JSON.parse(raw));
}
let replay = {startDate: start, strategies: [{...strategy, startDate: start, registeredAt: null, lastDate: start,
  amounts: Object.fromEntries([...seed.holdings, ['BIL', seed.cash]].map(([s, w]) => [s, w * seed.nav / base])), applied: targetAt(seed.signalDate)}]};
for (const p of exeter.points) {
  const market = evidenceByHash.get(p.sourceHash)?.marketRows, close = market?.find(r => r.date === p.date);
  if (!close) throw new Error('缺少原收盘证据 ' + p.date);
  // River's signals were computed today; the replay uses each one no earlier than Exeter traded on the same signal day.
  replay = queueTargets(replay, {[ID]: targetAt(p.signalDate)}, new Date(Date.parse(close.closeAt) - 1000).toISOString());
  replay = advanceLedger(replay, market.filter(r => r.date <= p.date), {observedAt: p.observedAt, sourceHash: p.sourceHash});
  if (replay.strategies[0].points.at(-1)?.date !== p.date) throw new Error('回放日期不一致 ' + p.date);
}
const played = replay.strategies[0];
played.points.forEach(p => {p.replayed = true;});
Object.assign(strategy, {points: played.points, lastDate: played.lastDate, amounts: played.amounts, applied: played.applied, pending: played.pending,
  replay: {start, through: played.lastDate, days: played.points.length, baseline: panel.meta.end, sourceStrategyId: exeter.id}});
const signalDate = source.signalThrough ?? source.meta.end;
const registered = queueTargets(state, {[ID]: targetAt(signalDate)}, at);
registered.strategies.at(-1).pending.observedAt = at;

next.notes = [...next.notes, 'Exeter-River 于 ' + at.slice(0, 10) + ' 去掉加速灯、用受伤做空 1 倍换掉财报季灯并重新登记（' + ID + '），原版 ' + REPLACES + ' 归档。规则按已知历史选定，登记以前的净值均为回放，真正的样本外记录从登记后的首个收盘开始。'];
registered.configHash = audit.nextConfigHash = configDigest(next);
Object.assign(audit, {replay: strategy.replay, seed: {date: start, nav: seed.nav / base, holdings: seed.holdings, cash: seed.cash}, setsSHA256: river.setsSHA256,
  signalThrough: river.through, signalSources: river.sources, inputHash: panel.meta.inputHash,
  backtest: {range: backtest.range, metrics: backtest.metrics}, initialTarget: registered.strategies.at(-1).pending,
  gfsi: {sourceRevision: gfsi.sourceRevision, through: gfsi.through}, revisionZero: backtest.audit.revisionZero,
  hindsight: '16 套参数在 2026-12-22 抽取，GFSI 顶底在 2026-12-25 选定，受伤做空在 2026-12-27 选定，此前数据都已看过，登记以前的表现不是独立检验。'});

const [daily, details] = await Promise.all(['public/history-daily.json', 'public/history-positions.json'].map(read));
const seriesOf = id => validationHistory(daily, details, live.researchHistory, panel, live.customHistory, rates, live.vixTermRelease, registered.strategies.find(s => s.id === id), gfsi, bb, revision, breadth, river);
const series = seriesOf(ID), main = seriesOf(exeter.id);
const validation = {...main, strategies: {...main.strategies, [ID]: series.strategies[ID]},
  parallel: {[ID]: {customVersion: series.customVersion, customSignalThrough: series.customSignalThrough, latestTarget: series.latestTarget}}};
const pick = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Number(v.toFixed(4))]));
console.log(JSON.stringify({id: ID, registeredAt: at, cagr: backtest.metrics.cagr, mdd: backtest.metrics.mdd, sharpe: backtest.metrics.sharpe,
  ledger: strategy.points.map(p => [p.date, p.signalDate, Number(p.nav.toFixed(5)), pick(p.weights), p.rebalanced]),
  validation: series.strategies[ID].slice(-6).map(p => [p.date, Number(p.nav.toFixed(5)), pick(p.weights), p.rebalanced]),
  pending: [signalDate, pick(registered.strategies.at(-1).pending.weights)]}, null, 1));
if (!dry) {
  await save(`tracking/registrations/${ID}.json`, JSON.stringify(audit, null, 2) + '\n');
  await save('tracking/config.json', JSON.stringify(next, null, 2) + '\n');
  await save('tracking/state.json', JSON.stringify(registered));
  await save('public/forward.json', JSON.stringify({...publicLedger(registered, registered.lastCheck), validation}));
}
