// 按上游现行规则重算历史信号输入 public/custom-inputs.json 里的红点与 CCC 信号（只改 2007 年起的这几位和对应读数）。
//
//   python3 scripts/signal-panel/red_flags.py ../best-weights /tmp/red.json
//   node scripts/signal-panel/rebuild.mjs --red /tmp/red.json --ccc ../ccc-spread [--check-only]
//
// CCC 用 worker/sources.js 的 computeCredit（与每日跟踪同一段代码）和 ccc-spread 的原始数据、现行参数；
// 2026-12-13 首次重算前已核对：用旧参数（单条 200 日线）复算，与原输入 2007 年起逐日一致。
// 上游规则没变时再跑一遍应当显示"无变化"，可用 --check-only 确认。
// 写入后要同步：seed-assets 压缩件、public/daily-live.json 里 customHistory 的 inputHash，以及按输入版本区分的测试基准值。
import {readFileSync, writeFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, all) => x.startsWith('--') ? [...a, [x.slice(2), all[i + 1]?.startsWith('--') ? true : all[i + 1] ?? true]] : a, []));
if (!args.red || !args.ccc) throw new Error('须指定 --red <red_flags.py 的输出> --ccc <ccc-spread 目录>');
const ROOT = new URL('../../', import.meta.url);
const src = readFileSync(new URL('worker/sources.js', ROOT), 'utf8');
const {computeCredit} = await import('data:text/javascript,' + encodeURIComponent(src.replace(/^export /gm, '') + '\nexport {computeCredit};'));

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

const red = JSON.parse(readFileSync(args.red, 'utf8')).rows, rows = aligned(topMa.length === 1 ? topMa[0] : topMa);
const setb = (m, k, v) => v ? m | bit[k] : m & ~bit[k], changes = {};
P.dates.forEach((d, i) => {
  if (d < FROM) return;
  const r = red[d], c = rows[i];
  if (!r || !c) throw new Error('缺新信号 ' + d);
  let m = P.signals[i]; const before = m;
  m = setb(m, 'red', r.red); m = setb(m, 'red_ad', r.red_ad);
  for (const [k, f] of flags) m = setb(m, k, c[f]);
  for (const k of P.signalTypes) if ((before ^ m) & bit[k]) (changes[k] ??= []).push(d);
  P.signals[i] = m;
  const old = P.readings[i] ?? [null, null, null, null, null, null];
  P.readings[i] = [r.temp === null ? old[0] : Math.round(r.temp * 100) / 100, old[1], c.spread, c.ma200, c.percentile, c.observationDate];
});
for (const [k, v] of Object.entries(changes)) console.log(`${k} 变化 ${v.length} 天：${v.slice(0, 12).join(' ')}${v.length > 12 ? ' …' : ''}`);
if (!Object.keys(changes).length) { console.log('与现有输入一致，无变化。'); process.exit(0); }
if (args['check-only']) process.exit(0);
const {inputHash, ...meta} = P.meta;
const revision = new Date().toISOString().slice(0, 10);
P.meta = {...meta, signalRevision: revision, previousInputHash: inputHash};
P.meta.inputHash = createHash('sha256').update(JSON.stringify(P)).digest('hex');
const text = JSON.stringify(P);
writeFileSync(new URL('public/custom-inputs.json', ROOT), text);
writeFileSync(new URL('seed-assets/public__custom-inputs.json.gz', ROOT), gzipSync(text, {level: 9}));
const livePath = new URL('public/daily-live.json', ROOT), live = readFileSync(livePath, 'utf8');
writeFileSync(livePath, live.split(inputHash).join(P.meta.inputHash));
console.log(`输入哈希 ${inputHash.slice(0, 12)} → ${P.meta.inputHash.slice(0, 12)}；已更新 seed-assets 与 daily-live.json。测试基准值按输入版本区分，需另行补上新版本的值。`);
