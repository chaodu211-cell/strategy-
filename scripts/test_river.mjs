// Exeter-River：16 套信号、平均与缩放、并行登记，以及单套策略不受影响。
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {riverCodes, gfsiSeries, BIT} from '../lib/river-signals.js';
import {validateRiverAsset, vxExpiry, fetchS41} from './river-signals.mjs';
import {advanceLedger, queueTargets} from '../lib/forward-ledger.js';
import {registerParallelStrategy, configDigest} from '../lib/custom-registration.js';
import '../public/custom-backtest.js';
import '../public/strategy-copy.js';

const C = globalThis.CustomBacktest, read = async p => JSON.parse(await readFile(new URL('../' + p, import.meta.url), 'utf8'));
const [sets, asset, panel, live, config, rates, gfsi, bb, revision, breadth] = await Promise.all([
  'public/river-sets.json', 'public/river-signals.json', 'public/custom-inputs.json', 'public/daily-live.json', 'tracking/config.json', 'public/dgs30.json',
  'public/gfsi-signals.json', 'public/bb-oas.json', 'public/revision-zero.json', 'public/breadth-signals.json'].map(read));

// --- Parameter sets and stored signals ---
assert.equal(sets.sets.length, 16);
assert.equal(new Set(sets.sets.map(u => JSON.stringify(u))).size, 16, '16 套互不相同');
const labelled = globalThis.StrategyCopy.PARAMS.flatMap(([, list]) => list.map(([key]) => key)).sort();
assert.deepEqual(labelled, Object.keys(sets.sets[0]).sort(), '页面的参数表列全了 23 个门槛');
validateRiverAsset(asset, sets);
assert.throws(() => validateRiverAsset(asset, {...sets, sets: sets.sets.map((u, i) => i ? u : {...u, red_q: u.red_q + 1})}), /无效/, '改动参数后旧信号作废');
assert.throws(() => validateRiverAsset({...asset, codes: asset.codes.slice(1)}, sets), /无效/);
// Golden counts through 2026-12-18, checked day by day against scripts/robustness-2026-12/opt_pub.py on 2026-12-22.
const upTo = asset.dates.indexOf('2026-12-18'), counts = {};
assert.ok(upTo > 0);
for (const [key, bit] of Object.entries(BIT)) counts[key] = asset.codes.slice(0, upTo + 1).flat().filter(code => code >> bit & 1).length;
assert.deepEqual(counts, {red: 3159, red_ad: 3053, blue: 1716, blue_soft: 94, yellow: 182, ccc_top: 173, ccc_stress: 13718, ccc_above: 38363, triangle: 190, gfsi: 172});

// --- Signal arithmetic on small synthetic inputs ---
assert.deepEqual([[2026, 12], [2027, 0], [2027, 1]].map(([y, m]) => vxExpiry(y * 12 + m)), ['2027-01-20', '2027-01-20', '2027-02-17']);
const settle = {'2026-12-16': 20, '2027-01-20': 21, '2027-02-17': 22, '2027-03-17': 23, '2027-04-21': 24.5};
const fetchVx = async url => {
  const day = /VX_(.+)\.csv/.exec(url)[1];
  return settle[day] ? new Response(`Trade Date,Futures,Settle\n2026-12-15,x,${settle[day]}\n2026-12-16,x,${settle[day] + 1}\n`) : new Response('', {status: 404});
};
assert.deepEqual(await fetchS41(fetchVx, ['2026-12-15', '2026-12-16', '2026-12-17']), {'2026-12-15': 3, '2026-12-16': 3.5}, '到期当天换月，缺结算价的日子不返回');
{
  const days = Array.from({length: 40}, (_, i) => new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10)), flat = v => days.map(() => v);
  const fast = days.map((_, i) => i === 10 ? 5 : 50), s41 = Object.fromEntries(days.map((d, i) => [d, i < 8 ? 1 : i < 15 ? -1 : 1]));
  const best = {dates: days, temperature_sell: flat(50), temperature_fast: fast, vix: flat(40), tdc: flat(10), ndx: flat(100), repricing: flat(false)};
  const credit = {raw: new Map(days.map(d => [d, 5])), nasdaq: new Map(days.map(d => [d, 100]))};
  const series = gfsiSeries(days.map(date => ({date, mkt: '100', pct3y: '10'})), days);
  const codes = riverCodes({best, s41, credit, gfsi: series}, [sets.current], days).map(r => r[0]);
  assert.equal(codes[10], 1 << BIT.blue);
  assert.deepEqual(codes.flatMap((c, i) => c >> BIT.triangle & 1 ? [i] : []), [17], '倒挂期间有蓝点，转正第三天触发');
}
assert.deepEqual(gfsiSeries([['2026-01-02', '80'], ['2026-01-05', ''], ['2026-01-06', '']].map(([date, pct3y]) => ({date, mkt: '1', pct3y})), ['2026-01-02', '2026-01-06']),
  {dates: ['2026-01-02', '2026-01-06'], close: [1, 1], percentile: [80, 80]}, '剔除休市日，缺值沿用前值');

// --- Averaging ---
const exeter = config.custom, scale = .85, river = structuredClone(config.parallel.find(x => x.custom.ensemble?.id === asset.id).custom);
// River 从 2026-12-27 起有自己的规则（受伤做空），不再等于 Exeter 加 16 套平均，所以直接测登记的配置。
assert.deepEqual([river.name, river.band, river.ensemble], ['Exeter-River', .1, {id: asset.id, scale, gfsi: 'published'}]);
assert.deepEqual(['rev_accel', 'season', 'season_hurt'].map(id => river.rules.find(r => r.id === id)).map(r => [r.action, r.value]), [['ignore', 4], ['ignore', .5], ['short', 1]]);
const inputs = cfg => C.extendInputs(panel, null, rates, live.vixTermRelease, cfg, gfsi, bb, revision, breadth, asset);
const source = inputs(river), end = source.dates.length - 1;
const valid = cfg => C.validate({...cfg, end: source.meta.end}, source);
assert.throws(() => valid({...river, ensemble: {id: asset.id, scale: 1.2}}), /仓位系数/);
assert.throws(() => valid({...river, ensemble: {id: 'other', scale}}), /设置无效/);
assert.throws(() => valid({...river, ensemble: {id: asset.id, scale, gfsi: 'own'}}), /设置无效/);
assert.throws(() => C.validate({...river, end: source.meta.end}, {...source, ensembleMembers: undefined}), /缺少 16 套信号/);
assert.throws(() => C.withEnsembleInputs(source, river, {...asset, through: '2020-01-01'}), /未覆盖/);
const single = valid(Object.fromEntries(Object.entries(river).filter(([k]) => k !== 'ensemble')));
const members = source.ensembleMembers.map(m => C.targetSeries({...source, ...m}, single, end)), mixed = C.targetSeries(source, valid(river), end);
const bil = source.symbols.findIndex(s => s.symbol === 'BIL');
for (let t = 0; t <= end; t += 7) {
  source.symbols.forEach((_, j) => {
    if (j !== bil) assert.ok(Math.abs(mixed[t].weights[j] - scale * members.reduce((a, m) => a + m[t].weights[j], 0) / 16) < 1e-12);
  });
  assert.ok(Math.abs(mixed[t].weights.reduce((a, b) => a + b, 0) - 1) < 1e-9);
  assert.equal(mixed[t].ensemble.groups.flatMap(g => g.members).length, 16);
}
// The same signals in every set, at full size, are exactly the single strategy.
const plain = inputs(exeter);
const same = Array.from({length: 16}, () => ({signals: plain.signals, vixTermRelease: plain.vixTermRelease, gfsiSignals: plain.gfsiSignals}));
const run = (data, cfg) => C.run(data, {...cfg, start: '2015-01-02', end: data.meta.end});
const a = run(plain, exeter), b = run({...plain, ensembleMembers: same}, {...exeter, ensemble: {id: asset.id, scale: 1}});
assert.equal(a.history.length, b.history.length);
a.history.forEach((p, i) => assert.ok(Math.abs(p.nav / b.history[i].nav - 1) < 1e-9, '16 套相同时应与单套逐日一致 ' + p.date));
const full = C.run(source, {...river, end: source.meta.end}).metrics;
assert.ok(full.cagr > .92 && full.cagr < .98 && full.mdd > -.32 && full.mdd < -.28, JSON.stringify(full));
// 不带 gfsi 标记的旧登记版仍用 16 套各自算的 GFSI 底，原样不变；去掉标记的新版则不同。
{
  const old = (await read('tracking/registrations/custom-exeter-river-85.json')).configSnapshot, data = inputs(old), m = C.run(data, {...old, end: data.meta.end}).metrics;
  assert.ok(source.ensembleMembers.every(x => !x.gfsiSignals) && data.ensembleMembers.every(x => x.gfsiSignals));
  // 2026-12-26 盈利修正订正后零点由 18 个变 14 个；用订正前的数据是 .728 / -.353。
  assert.ok(Math.abs(m.cagr - .7274) < .0006 && Math.abs(m.mdd + .3616) < .0006, JSON.stringify(m));
}

// --- Why the sets moved ---
{
  const S = globalThis.StrategyCopy, points = Object.values(C.run(source, {...river, end: source.meta.end}).details.points);
  let last = points[0], trades = 0;
  for (const p of points.slice(1)) {
    if (!p.rebalanced) continue;
    const c = S.causes(last.ensemble, p.ensemble);
    assert.equal(c.list.reduce((s, x) => s + x.count, c.same), 16, '每套恰好归入一条');
    assert.ok(!/undefined|NaN|null/.test(c.rest));
    assert.equal([...c.rest.matchAll(/[：，](\d+) 套/g)].reduce((s, m) => s + Number(m[1]), 0), c.same, c.rest);
    assert.equal(new Set(c.list.map(x => x.title)).size, c.list.length, '同一件事只写一条');
    assert.ok(Math.abs(c.list.reduce((s, x) => s + x.effect, 0) - (c.after - c.before)) < 1e-9, '各条影响之和等于平均值的变化');
    for (const x of c.list) assert.ok(!/的目标调整|undefined|NaN|null|（）/.test(S.causeText(x)), p.signalDate + ' 未说明原因：' + S.causeText(x));
    // Ledger points recorded before per-set facts existed are explained from their states alone.
    const bare = e => {const {members, shared, ...rest} = e; return rest;}, old = S.causes(bare(last.ensemble), bare(p.ensemble));
    assert.ok(old.list.every(x => !/undefined|NaN|null|（）/.test(S.causeText(x))), p.signalDate);
    last = p; trades++;
  }
  assert.ok(trades > 400);
}

// --- Entry rule and ledger ---
const none = {bottomEntries: Array(16).fill(null)}, one = {bottomEntries: ['gfsi 2026-01-02', ...Array(15).fill(null)]};
assert.equal(C.entersBottom(one, none), true);
assert.equal(C.entersBottom(one, one), false);
assert.equal(C.entersBottom(none, one), false, '退出抄底仍走再平衡带');
assert.equal(C.entersBottom({gfsiSignalDate: 'x'}, {gfsiSignalDate: 'y'}), true);
const row = (date, p) => ({date, closeAt: date + 'T21:00:00Z', prices: {TQQQ: p, BIL: 100}, costs: {TQQQ: 0, BIL: 0}, tradable: {TQQQ: true, BIL: true}});
const book = applied => ({startDate: '2026-01-05', strategies: [{id: 'r', band: .1, startDate: '2026-01-05', lastDate: '2026-01-05', amounts: {TQQQ: .5, BIL: .5}, points: [], pending: null, applied}]});
const target = entries => ({r: {signalDate: '2026-01-05', weights: {TQQQ: .55, BIL: .45}, ...entries, ensemble: {mean: 2, scale, count: 16, groups: []}}});
const traded = entries => advanceLedger(queueTargets(book(none), target(entries), '2026-01-05T23:00:00Z'), [row('2026-01-05', 10), row('2026-01-06', 10)], {observedAt: '2026-01-06T22:00:00Z', sourceHash: 'x'}).strategies[0].points[0];
assert.equal(traded(none).rebalanced, false, '5 个百分点的偏离在带内');
assert.equal(traded(one).rebalanced, true, '有一套新进入抄底就调仓');
assert.equal(traded(one).ensemble.mean, 2);

// --- Registration beside the main strategy ---
const state = {configHash: configDigest(config), strategies: [{id: config.customId, name: 'Exeter', points: [1]}]}, before = structuredClone(state);
const options = {id: 'custom-test-river', startDate: '2026-12-22', registeredAt: '2026-12-22T10:00:00Z', basedOn: config.customId};
const next = registerParallelStrategy(state, config, river, options);
assert.deepEqual(state, before, '不改输入');
assert.deepEqual(next.state.strategies[0], before.strategies[0], '原策略不归档、不改动');
assert.equal(next.config.customId, config.customId);
assert.equal(next.state.configHash, configDigest(next.config));
assert.throws(() => registerParallelStrategy(next.state, next.config, river, options), /已登记/);
assert.throws(() => registerParallelStrategy(state, config, river, {...options, startDate: '2026-12-01'}), /回填/);

{
  const id = 'custom-test-river-2', other = {...river, ensemble: {id: asset.id, scale: .5}}, swapped = registerParallelStrategy(next.state, next.config, other, {...options, id, replaces: options.id});
  assert.deepEqual(swapped.config.parallel.filter(x => x.id.startsWith('custom-test')).map(x => x.id), [id], '新版替换旧版');
  const old = swapped.state.strategies.find(s => s.id === options.id);
  assert.equal(old.archivedAt, options.registeredAt);
  assert.deepEqual(old.points, next.state.strategies.find(s => s.id === options.id).points, '旧版净值点不动');
  assert.equal(swapped.state.strategies.find(s => s.id === config.customId).archivedAt, undefined);
  assert.throws(() => registerParallelStrategy(next.state, next.config, other, {...options, id, replaces: 'custom-none'}), /未找到/);
}

// --- What is registered now ---
const [ledger, forward] = await Promise.all(['tracking/state.json', 'public/forward.json'].map(read));
assert.equal(ledger.configHash, configDigest(config));
for (const {id, custom} of config.parallel ?? []) {
  const s = ledger.strategies.find(x => x.id === id), main = ledger.strategies.find(x => x.id === config.customId);
  assert.equal(s.configVersion, configDigest(custom));
  assert.equal(s.points[0].date, main.points[0].date, '账本起点与 Exeter 相同');
  assert.ok(s.points.every(p => p.replayed || p.observedAt > s.registeredAt), '登记以前的点都标为回放');
  const [x, y] = [id, config.customId].map(k => forward.validation.strategies[k]);
  assert.deepEqual([x[0].date, x[0].nav], [y[0].date, y[0].nav], '样本外检验同一天从 1 开始');
}
console.log(JSON.stringify({riverSignalsPinned: true, averageIsLinear: true, identicalSetsMatchSingle: true, perMemberEntry: true, parallelRegistration: true}));
