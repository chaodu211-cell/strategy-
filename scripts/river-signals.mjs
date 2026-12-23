// 维护 public/river-signals.json：Exeter-River 的 16 套每日信号。已写入的日期不再改动，只在末尾追加。
//   node scripts/river-signals.mjs --init   从头生成（仅登记前使用；文件已存在时拒绝覆盖）
import {readFile, writeFile, rename} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve, dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {BIT, riverCodes, gfsiSeries} from '../lib/river-signals.js';
import {loadRemoteSources, loadGfsiSignals, parseCSV} from '../worker/sources.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PATH = 'public/river-signals.json';
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const VX = 'https://cdn.cboe.com/data/us/futures/market_statistics/historical_data/VX/VX_';

export const riverSets = async () => JSON.parse(await readFile(resolve(root, 'public/river-sets.json'), 'utf8'));

export function validateRiverAsset(asset, definition) {
  const {dates, codes, s41} = asset ?? {};
  if (asset?.schemaVersion !== 1 || asset.id !== definition.id || asset.setsSHA256 !== digest(definition.sets) ||
    !Array.isArray(dates) || !dates.length || codes?.length !== dates.length || asset.through !== dates.at(-1) ||
    dates.some((d, i) => !DATE.test(d) || (i && d <= dates[i - 1])) ||
    codes.some(row => row.length !== definition.sets.length || row.some(c => !Number.isInteger(c) || c < 0 || c > 2047)) ||
    !s41 || !Object.entries(s41).every(([d, v]) => DATE.test(d) && Number.isFinite(v)))throw new Error('River 信号文件无效');
  return asset;
}

const iso = day => day.toISOString().slice(0, 10);
const shift = (date, days) => iso(new Date(Date.parse(date) + days * 86400000));
// 月度 VX 合约到期日 = 次月第三个周五往前 30 天。遇假日提前一天，由取数时回退。
export function vxExpiry(month) {
  const first = new Date(Date.UTC(Math.floor(month / 12), month % 12 + 1, 1));
  return shift(iso(new Date(+first + ((5 - first.getUTCDay() + 7) % 7 + 14) * 86400000)), -30);
}
async function contract(fetchImpl, month) {
  const rule = vxExpiry(month);
  for (const expiry of [rule, shift(rule, -1)]) {
    const response = await fetchImpl(VX + expiry + '.csv', {headers: {'User-Agent': 'Mozilla/5.0'}, signal: AbortSignal.timeout(15000)});
    if ([403, 404].includes(response.status)) continue;
    if (!response.ok) throw new Error(`Cboe VX ${expiry} HTTP ${response.status}`);
    const rows = parseCSV(await response.text());
    if (!rows.length || !Object.hasOwn(rows[0], 'Settle')) throw new Error(`Cboe VX ${expiry} 格式无效`);
    return {expiry, settle: new Map(rows.filter(r => Number(r.Settle) > 0).map(r => [r['Trade Date'], Number(r.Settle)]))};
  }
  throw new Error(`Cboe 缺少 VX ${rule} 合约`);
}
/** S41 = 第 4 个月减第 1 个月的结算价，当天到期的合约不算（best-weights vix_term.py 口径）。缺任一腿的日子不返回。 */
export async function fetchS41(fetchImpl, days) {
  const cache = new Map(), out = {};
  const get = month => {if (!cache.has(month)) cache.set(month, contract(fetchImpl, month)); return cache.get(month);};
  for (const day of days) {
    let month = Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1;
    if ((await get(month)).expiry <= day) month++;
    const [near, , , far] = await Promise.all([0, 1, 2, 3].map(i => get(month + i)));
    const a = near.settle.get(day), b = far.settle.get(day);
    if (a !== undefined && b !== undefined) out[day] = Number((b - a).toFixed(6));
  }
  return out;
}

/** dates: 已核验的 ETF 交易日（冻结面板 + 已追加的自定义行）。数据没到齐的日子留到下次。 */
export async function refreshRiver(fetchImpl, remote, gfsiSignals, dates, asset) {
  const definition = await riverSets();
  if (asset) {
    validateRiverAsset(asset, definition);
    if (dates.slice(0, asset.dates.length).join() !== asset.dates.join()) throw new Error('River 信号日期与交易日历不一致');
    if (dates.at(-1) <= asset.through) return asset;
  }
  const best = remote.best.data.series, {commitSHA} = remote.best.source;
  for (const key of ['temperature_sell', 'temperature_fast', 'vix', 'tdc', 'ndx', 'repricing'])
    if (best[key]?.length !== best.dates.length) throw new Error('River 缺少最优拟合序列 ' + key);
  const text = async url => {
    const response = await fetchImpl(url, {signal: AbortSignal.timeout(20000)});
    if (!response.ok) throw new Error(`${url.split('/').at(-1)} HTTP ${response.status}`);
    return response.text();
  };
  let s41 = asset?.s41;
  if (!s41) {
    const history = parseCSV(await text(`https://raw.githubusercontent.com/chaodu211-cell/best-weights/${commitSHA}/vix_term_history.csv`));
    s41 = Object.fromEntries(history.map(r => [r.date, Number(r.S41)]));
  }
  const known = Object.keys(s41).sort().at(-1), wanted = best.dates.filter(d => d > known && d <= dates.at(-1));
  if (wanted.length) s41 = {...s41, ...await fetchS41(fetchImpl, wanted)};
  const daily = gfsiSeries(parseCSV(await text(`https://raw.githubusercontent.com/chaodu211-cell/GFSI/${gfsiSignals.sourceRevision}/output/web/daily.csv`)), [...remote.credit.nasdaq.keys(), ...best.dates]);
  const through = [best.dates.at(-1), Object.keys(s41).sort().at(-1), gfsiSignals.through, daily.dates.at(-1), remote.credit.rowThrough].sort()[0];
  const covered = dates.filter(d => d <= through);
  if (asset && covered.length <= asset.dates.length) return asset;
  const raw = remote.credit.raw;
  if ([...raw.keys()][0] > '2005-12-31') throw new Error('CCC 历史被截短，River 暂停更新');
  const codes = riverCodes({best, s41, credit: {raw, nasdaq: remote.credit.nasdaq}, gfsi: daily}, definition.sets, covered);
  const kept = asset?.codes ?? [], revised = kept.filter((row, i) => row.some((c, m) => c !== codes[i][m])).length;
  if (revised) console.log(`River：上游改写了 ${revised} 个旧交易日的读数，沿用当时记录的信号。`);
  return validateRiverAsset({
    schemaVersion: 1, id: definition.id, setsSHA256: digest(definition.sets),
    initializedThrough: asset?.initializedThrough ?? covered.at(-1), through: covered.at(-1),
    sources: {bestWeights: commitSHA, credit: remote.credit.source.commitSHA, gfsi: gfsiSignals.sourceRevision},
    s41, dates: covered, codes: [...kept, ...codes.slice(kept.length)],
  }, definition);
}
/**
 * 断更时的 River 信号：只补到 through 的临时副本，不存档。断掉的来源没有新触发，CCC 的压力和高于均线保持上一日。
 * dates: 到 through 为止的 ETF 交易日。
 */
export async function provisionalRiver(fetchImpl, {best, credit, gfsiSignals, creditThrough}, dates, asset) {
  const definition = await riverSets(), days = dates.filter(d => d > asset.through);
  if (!days.length) return asset;
  const series = best?.data?.series ?? {dates: [], temperature_sell: [], temperature_fast: [], vix: [], tdc: [], ndx: [], repricing: []};
  let s41 = asset.s41, gfsi = {dates: [], close: [], percentile: []};
  const known = Object.keys(s41).sort().at(-1), wanted = series.dates.filter(d => d > known && d <= days.at(-1));
  if (wanted.length) try {s41 = {...s41, ...await fetchS41(fetchImpl, wanted)};} catch {}
  const nasdaq = credit?.verified ? credit.nasdaq : new Map();
  if (gfsiSignals?.sourceRevision && gfsiSignals.through >= days[0]) try {
    const response = await fetchImpl(`https://raw.githubusercontent.com/chaodu211-cell/GFSI/${gfsiSignals.sourceRevision}/output/web/daily.csv`, {signal: AbortSignal.timeout(20000)});
    if (response.ok) gfsi = gfsiSeries(parseCSV(await response.text()), [...nasdaq.keys(), ...series.dates]);
  } catch {}
  const computed = riverCodes({best: series, s41, credit: {raw: credit?.verified ? credit.raw : new Map(), nasdaq}, gfsi}, definition.sets, dates);
  const held = (1 << BIT.ccc_stress) | (1 << BIT.ccc_above), credits = held | (1 << BIT.ccc_top), codes = [...asset.codes];
  for (const day of days) {
    const row = computed[dates.indexOf(day)];
    codes.push(day <= (creditThrough ?? '') && credit?.verified ? row : row.map((code, m) => (code & ~credits) | (codes.at(-1)[m] & held)));
  }
  return {...asset, through: days.at(-1), dates: [...asset.dates, ...days], codes, s41};
}
export async function saveRiver(asset) {
  await writeFile(resolve(root, PATH + '.tmp'), JSON.stringify(asset));
  await rename(resolve(root, PATH + '.tmp'), resolve(root, PATH));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!process.argv.includes('--init')) throw new Error('只支持 --init；日常追加由 daily-update.mjs 完成。');
  if (await readFile(resolve(root, PATH)).then(() => true, () => false)) throw new Error('River 信号文件已存在，不能重写历史。');
  const read = async p => JSON.parse(await readFile(resolve(root, p), 'utf8'));
  const [panel, state, market, previous] = await Promise.all(['public/custom-inputs.json', 'tracking/state.json', '.runtime/market.json', 'public/gfsi-signals.json'].map(read));
  const remote = await loadRemoteSources(fetch, market);
  if (remote.errors.length) throw new Error(remote.errors.join(' '));
  const gfsi = await loadGfsiSignals(fetch, previous);
  const asset = await refreshRiver(fetch, remote, gfsi, [...panel.dates, ...state.customRows.map(r => r.date)], null);
  await saveRiver(asset);
  console.log(JSON.stringify({through: asset.through, days: asset.dates.length, bytes: JSON.stringify(asset).length, sources: asset.sources}));
}
