// 从上游发布产物更新冻结历史里的最优拟合红、蓝点与 CCC 信号。
//
//   node scripts/signal-panel/rebuild.mjs --best-page index.html --best-status status.json \
//     --best-snapshots ../best-weights/_信号快照.csv --ccc ../ccc-spread [--check-only]
//
// CCC 用 worker/sources.js 的 computeCredit（与每日跟踪同一段代码）和 ccc-spread 的原始数据、现行参数；
// 2026-12-13 首次重算前已核对：用旧参数（单条 200 日线）复算，与原输入 2007 年起逐日一致。
// 上游规则没变时再跑一遍应当显示"无变化"，可用 --check-only 确认。
// 写入后要同步：seed-assets 压缩件、public/daily-live.json 里 customHistory 的 inputHash，以及按输入版本区分的测试基准值。
import {readFileSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {computeCredit, embeddedJSON, parseCSV} from '../../worker/sources.js';

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, all) => x.startsWith('--') ? [...a, [x.slice(2), all[i + 1]?.startsWith('--') ? true : all[i + 1] ?? true]] : a, []));
if (!args.ccc || !(args.red || args['best-page'] && args['best-status'] && args['best-snapshots'])) {
  throw new Error('须指定 --ccc 和 --best-page、--best-status、--best-snapshots，或用 --red 核验旧版红点。');
}
const ROOT = new URL('../../', import.meta.url);

function publishedBest() {
  const status = JSON.parse(readFileSync(args['best-status'], 'utf8'));
  const data = embeddedJSON(readFileSync(args['best-page'], 'utf8'), 'D');
  const {dates, temperature_sell: temperatures} = data.series;
  const published = data.alerts.flags;
  const names = [
    ['red', 'hot', '实心红点'], ['red_ad', 'hot_ad', '空心红点'],
    ['blue', 'cold', '实心蓝点'], ['blue_soft', 'cold_soft', '空心蓝点']
  ];
  if (!/^[0-9a-f]{40}$/.test(status.sha) || status.as_of !== data.as_of || dates.at(-1) !== data.as_of ||
      temperatures.length !== dates.length || dates.some((date, i) => i && date <= dates[i - 1]) ||
      names.some(([, key]) => published[key]?.length !== dates.length)) {
    throw new Error('最优拟合发布版本、日期或旗标无效。');
  }
  const snapshots = new Map(parseCSV(readFileSync(args['best-snapshots'], 'utf8')).map(row => [row['日期'], row]));
  const rows = dates.map((date, index) => {
    const snapshot = snapshots.get(date);
    const values = names.map(([key, flag, column]) => {
      const observed = snapshot?.[column];
      const value = published[flag][index];
      if (typeof value !== 'boolean' || (observed && !['0', '1'].includes(observed))) {
        throw new Error('最优拟合旗标无效 ' + date + ' ' + column);
      }
      return [key, observed ? observed === '1' : value];
    });
    const temp = snapshot?.['红点温度'] ? Number(snapshot['红点温度']) : temperatures[index];
    if (temp !== null && !Number.isFinite(temp)) throw new Error('最优拟合红点读数无效 ' + date);
    return [date, {...Object.fromEntries(values), temp}];
  });
  return {rows: Object.fromEntries(rows), revision: status.sha};
}

const csv = f => new Map(readFileSync(f, 'utf8').trim().split('\n').slice(1).map(l => l.split(',')).map(([d, v]) => [d, Number(v)]));
const raw = csv(`${args.ccc}/data/ccc_oas.csv`), nas = csv(`${args.ccc}/data/nasdaq.csv`);
const page = readFileSync(`${args.ccc}/signals.py`, 'utf8');
const topMa = page.match(/TOP_MA\s*=\s*\(([^)]*)\)/)[1].split(',').map(Number).filter(Boolean);
const [botPct, botLook, botMa, botSlope, botDd, botCool] = page.match(/BOT_PCT, BOT_LOOK, BOT_MA, BOT_SLOPE, BOT_DD, BOT_COOL = ([^\n#]+)/)[1].split(',').map(Number);
const [topNear, topCool] = page.match(/TOP_NEAR, TOP_COOL = ([^\n#]+)/)[1].split(',').map(Number);
const params = {top_near: topNear, top_cool: topCool, bot_pct: botPct, bot_look: botLook, bot_ma: botMa, bot_slope: botSlope, bot_dd: botDd, bot_cool: botCool};

const P = JSON.parse(readFileSync(new URL('public/custom-inputs.json', ROOT), 'utf8'));
const bit = Object.fromEntries(P.signalTypes.map((t, i) => [t, 1 << i]));
const FROM = '2007-01-01';
// 输入第 D 日用前一个纳指交易日的 CCC 行（CCC 读数另滞后一日）
function aligned(topMaValue) {
  const S = computeCredit(raw, nas, {...params, top_ma: topMaValue}), at = new Map(S.map((r, i) => [r.date, i]));
  return P.dates.map(d => { const i = at.get(d) ?? S.findLastIndex(r => r.date < d) + 1; return i >= 1 ? S[i - 1] : null; });
}
const flags = [['ccc_top', 'top'], ['ccc_bot', 'bot'], ['ccc_stress', 'stress'], ['ccc_above', 'above200']];

const best = args['best-page'] ? publishedBest() : JSON.parse(readFileSync(args.red, 'utf8'));
const fitFlags = best.revision ? ['red', 'red_ad', 'blue', 'blue_soft'] : ['red', 'red_ad'];
const rows = aligned(topMa.length === 1 ? topMa[0] : topMa);
const setb = (m, k, v) => v ? m | bit[k] : m & ~bit[k], changes = {};
let readingChanges = 0;
P.dates.forEach((d, i) => {
  if (d < FROM) return;
  const r = best.rows[d], c = rows[i];
  if (!r || !c) throw new Error('缺新信号 ' + d);
  let m = P.signals[i]; const before = m;
  for (const key of fitFlags) m = setb(m, key, r[key]);
  for (const [k, f] of flags) m = setb(m, k, c[f]);
  for (const k of P.signalTypes) if ((before ^ m) & bit[k]) (changes[k] ??= []).push(d);
  P.signals[i] = m;
  const old = P.readings[i] ?? [null, null, null, null, null, null];
  const updated = [r.temp === null ? old[0] : Math.round(r.temp * 100) / 100, old[1], c.spread, c.ma200, c.percentile, c.observationDate];
  if (updated.some((value, j) => value !== old[j])) readingChanges++;
  P.readings[i] = updated;
});
for (const [k, v] of Object.entries(changes)) console.log(`${k} 变化 ${v.length} 天：${v.slice(0, 12).join(' ')}${v.length > 12 ? ' …' : ''}`);
if (readingChanges) console.log(`读数变化 ${readingChanges} 天。`);
if (!Object.keys(changes).length && !readingChanges) { console.log('与现有输入一致，无变化。'); process.exit(0); }
if (args['check-only']) process.exit(0);
const {inputHash, ...meta} = P.meta;
const revision = new Date().toISOString().slice(0, 10);
P.meta = {...meta, signalRevision: revision, previousInputHash: inputHash};
if (best.revision) {
  P.meta.bestSourceRevision = best.revision;
  P.meta.signalSource = '冻结研究面板的行情与黄点；红点及蓝点来自最优拟合发布产物，优先采用当日快照；CCC 见顶与高于线用 180–220 日五条均线平均。';
}
P.meta.inputHash = createHash('sha256').update(JSON.stringify(P)).digest('hex');
const text = JSON.stringify(P);
const livePath = new URL('public/daily-live.json', ROOT);
const live = JSON.parse(readFileSync(livePath, 'utf8'));
if (live.customHistory?.inputHash !== inputHash || live.customHistory.baseEnd !== P.meta.end) {
  throw new Error('每日历史的起点与冻结面板不一致。');
}
live.customHistory.inputHash = P.meta.inputHash;
writeFileSync(new URL('public/custom-inputs.json', ROOT), text);
writeFileSync(new URL('seed-assets/public__custom-inputs.json.gz', ROOT), gzipSync(text, {level: 9}));
writeFileSync(livePath, JSON.stringify(live));
console.log(`输入哈希 ${inputHash.slice(0, 12)} → ${P.meta.inputHash.slice(0, 12)}；已更新 seed-assets 与 daily-live.json。测试基准值按输入版本区分，需另行补上新版本的值。`);
