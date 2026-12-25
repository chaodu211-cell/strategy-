// Exeter-River 的 16 套信号。每套参数只用上游已发布的数据重算红、蓝、黄点、CCC、GFSI 与 vix反转：
//   最优拟合页面序列、VX 期货 S41、CCC 原始利差与纳指日历、GFSI 日度表。
// 口径与 scripts/robustness-2026-12（ups_bw.py、ups_credit.py、opt_pub.py）逐日一致，见 scripts/test_river.mjs。
// 每日一个 11 位掩码：0–8 与引擎的信号掩码同序（6 = CCC 见底，River 不用，恒为 0），9 = vix反转，10 = 各套按旧规则自算的 GFSI 底（2026-12-25 起的登记版不用它，改用 GFSI 仓库发布的）。
export const BIT = Object.freeze({red:0,red_ad:1,blue:2,blue_soft:3,yellow:4,ccc_top:5,ccc_stress:7,ccc_above:8,triangle:9,gfsi:10});
const finite = x => typeof x === 'number' && Number.isFinite(x);
const VX_PERSIST = 3, VX_WINDOW = 126, GFSI_FIRST = '2010-01-01';

// Rolling minimum of n consecutive values; null when any is missing.
function rollingMin(x, n) {
  return x.map((_, i) => {
    if (i < n - 1) return null;
    const window = x.slice(i - n + 1, i + 1);
    return window.every(finite) ? Math.min(...window) : null;
  });
}
// Linear-interpolated quantile of the last n rows, skipping gaps (pandas rolling.quantile).
function rollingQuantile(x, n, minimum, q) {
  const sorted = [], out = [];
  const place = v => {let a = 0, b = sorted.length; while (a < b) {const m = (a + b) >> 1; if (sorted[m] < v) a = m + 1; else b = m;} return a;};
  for (let i = 0; i < x.length; i++) {
    if (i >= n && finite(x[i - n])) sorted.splice(place(x[i - n]), 1);
    if (finite(x[i])) sorted.splice(place(x[i]), 0, x[i]);
    if (!sorted.length || sorted.length < minimum) {out.push(null); continue;}
    const h = q * (sorted.length - 1), lo = Math.floor(h), hi = Math.min(lo + 1, sorted.length - 1);
    out.push(sorted[lo] + (sorted[hi] - sorted[lo]) * (h - lo));
  }
  return out;
}
function rollingMax(x, n, minimum) {
  return x.map((_, i) => {
    const window = x.slice(Math.max(0, i - n + 1), i + 1).filter(finite);
    return window.length >= minimum ? Math.max(...window) : null;
  });
}
function rollingMean(x, n, minimum = n) {
  return x.map((_, i) => {
    const window = x.slice(Math.max(0, i - n + 1), i + 1).filter(finite);
    return window.length >= minimum ? window.reduce((a, b) => a + b, 0) / window.length : null;
  });
}
// First flag after a quiet stretch; every raw flag restarts the cooldown.
function cooled(flags, cooldown) {
  let last = -1e9;
  return flags.map((flag, i) => {
    if (!flag) return false;
    const fires = i - last > cooldown;
    last = i;
    return fires;
  });
}
function yellowDots(tdc, drawdown, u) {
  let armed = true, count = 0;
  return tdc.map((value, i) => {
    count = finite(value) && value > u.tdc_th ? count + 1 : 0;
    if (finite(value) && value < u.tdc_rearm) armed = true;
    const dd = drawdown[i];
    if (!armed || count < u.tdc_persist || !finite(dd) || dd > u.tdc_ddhi / 100) return false;
    armed = false;
    return dd > u.tdc_ddlo / 100;
  });
}
// best-weights vix_term.release_markers with this set's own blue dots.
function vixReleases(dates, blue, s41) {
  let inverted = false, positive = 0, lastBlue = -1;
  return dates.map((date, i) => {
    const value = s41[date];
    let fires = false;
    if (finite(value)) {
      if (!inverted) inverted = value < 0;
      else {
        positive = value > 0 ? positive + 1 : 0;
        if (positive === VX_PERSIST) {
          fires = lastBlue >= 0 && i - lastBlue <= VX_WINDOW;
          inverted = false; positive = 0; lastBlue = -1;
        }
      }
    }
    if (inverted && blue[i]) lastBlue = i;
    return fires;
  });
}
function prepareCredit({raw, nasdaq}) {
  const dates = [...nasdaq.keys()], observations = [...raw.keys()], close = [...nasdaq.values()];
  let at = -1;
  const spread = dates.map(date => {
    while (at + 1 < observations.length && observations[at + 1] <= date) at++;
    const day = observations[at];
    return day && (Date.parse(date) - Date.parse(day)) / 86400000 <= 7 ? raw.get(day) : null;
  });
  const high = rollingMax(close, 252, 126);
  return {dates, spread, drawdown: close.map((value, i) => high[i] === null ? null : value / high[i] - 1)};
}
function creditFlags({spread, drawdown}, u) {
  const means = [180, 190, 200, 210, 220].map(n => rollingMean(spread, Math.round(n * u.ccc_mascale)));
  const ma = spread.map((_, i) => means.every(m => m[i] !== null) ? means.reduce((sum, m) => sum + m[i], 0) / means.length : null);
  const above = spread.map((value, i) => finite(value) && ma[i] !== null && value > ma[i]);
  const cross = above.map((on, i) => on && i > 0 && finite(spread[i - 1]) && ma[i - 1] !== null && spread[i - 1] <= ma[i - 1] &&
    finite(drawdown[i]) && drawdown[i] >= -u.ccc_near / 100);
  const n = u.ccc_pctwin;
  const stress = spread.map((value, i) => {
    if (i < n - 1) return false;
    let count = 0;
    for (let k = i - n + 1; k <= i; k++) {if (!finite(spread[k])) return false; if (spread[k] <= value) count++;}
    return count * 100 / n >= u.ccc_pct;
  });
  return {top: cooled(cross, u.ccc_cool), stress, above};
}
function gfsiBottoms({close, percentile}, u, threshold) {
  const peak = rollingMax(percentile, u.gf_look, Math.min(5, u.gf_look));
  const ma = rollingMean(close, u.gf_ma, Math.trunc(u.gf_ma * .75));
  const raw = close.map((value, i) => i >= 20 && peak[i] !== null && peak[i] >= threshold && (value / close[i - 20] - 1) * 100 <= -u.gf_r);
  // Unlike the CCC cooldown, this one counts from the last signal, not from the last raw flag.
  let last = -1e9;
  return raw.flatMap((flag, i) => {
    if (!flag || i - last <= u.gf_cool) return [];
    last = i;
    const past = ma[i - u.gf_slope];
    return finite(ma[i]) && finite(past) && ma[i] / past - 1 >= 0 ? [i] : [];
  });
}
function gfsiEvents(gfsi, u) {
  const bottoms = gfsiBottoms(gfsi, u, u.gf_p);
  const restarts = u.gf_p < 85 ? gfsiBottoms(gfsi, u, 85).filter(i => bottoms.every(k => Math.abs(i - k) > 5)) : [];
  return [...bottoms, ...restarts].map(i => gfsi.dates[i]).filter(date => date >= GFSI_FIRST);
}
/** GFSI 日度表 → 纳指交易日上的收盘与三年分位（缺值最多沿用 3 日）。表里的美股假日行沿用前收盘，须剔除。 */
export function gfsiSeries(rows, sessions) {
  const calendar = new Set(sessions), first = [...calendar].sort()[0];
  const market = rows.filter(row => Number(row.mkt) > 0 && (row.date < first || calendar.has(row.date)));
  const byDate = market.map(row => row.pct3y === '' || row.pct3y === undefined ? null : Number(row.pct3y));
  let age = 99, last = null;
  const percentile = byDate.map(value => {
    if (finite(value)) {last = value; age = 0; return value;}
    age++;
    return age <= 3 ? last : null;
  });
  return {dates: market.map(row => row.date), close: market.map(row => Number(row.mkt)), percentile};
}
/**
 * best: 最优拟合页面的 series；s41: {日期: 第 4 月减第 1 月}；credit: {raw, nasdaq} 两个 Map；gfsi: gfsiSeries()。
 * dates: 要给出掩码的 ETF 交易日。返回 dates 对应的每日 16 个掩码。
 */
export function riverCodes({best, s41, credit, gfsi}, sets, dates) {
  const high = rollingMax(best.ndx, 252, 60), drawdown = best.ndx.map((v, i) => finite(v) && high[i] !== null ? v / high[i] - 1 : null);
  const ccc = prepareCredit(credit), bestIndex = new Map(best.dates.map((d, i) => [d, i])), index = new Map(dates.map((d, i) => [d, i]));
  // The credit row used on day D is the last Nasdaq session strictly before D.
  let k = 0;
  const creditIndex = dates.map(date => {while (k < ccc.dates.length && ccc.dates[k] < date) k++; return k - 1;});
  const codes = dates.map(() => Array(sets.length).fill(0));
  sets.forEach((u, m) => {
    const heat = rollingMin(best.temperature_sell, u.red_persist), prior = [null, ...heat.slice(0, -1)];
    const hot = (window, q) => {
      const line = rollingQuantile(prior, window, Math.min(504, window), q / 100);
      return heat.map((v, i) => finite(v) && line[i] !== null && v > line[i]);
    };
    const cold = best.temperature_fast.map((v, i) => finite(v) && v < u.blue_th && finite(best.vix[i]) && best.vix[i] >= u.blue_vix);
    const repriced = best.repricing.map(v => v === true || v === 1);
    const blue = cold.map((v, i) => v && !repriced[i]);
    const flags = {
      red: hot(u.red_win, u.red_q), red_ad: hot(u.redad_win, u.redad_q), blue, blue_soft: cold.map((v, i) => v && repriced[i]),
      yellow: yellowDots(best.tdc, drawdown, u), triangle: vixReleases(best.dates, blue, s41),
    };
    const c = creditFlags(ccc, u);
    dates.forEach((date, t) => {
      const i = bestIndex.get(date), j = creditIndex[t];
      let code = 0;
      if (i !== undefined) for (const [key, values] of Object.entries(flags)) if (values[i]) code |= 1 << BIT[key];
      if (j >= 0) {
        if (c.top[j]) code |= 1 << BIT.ccc_top;
        if (c.stress[j]) code |= 1 << BIT.ccc_stress;
        if (c.above[j]) code |= 1 << BIT.ccc_above;
      }
      codes[t][m] = code;
    });
    for (const day of gfsiEvents(gfsi, u)) {
      const t = index.get(day) ?? dates.findIndex(d => d >= day);
      if (t >= 0) codes[t][m] |= 1 << BIT.gfsi;
    }
  });
  return codes;
}
