#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Fetch actual adjusted ETF closes; never fall back to unadjusted prices."""
import datetime as dt
import json
import math
import os
import ssl
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
SYMBOLS = ['QQQ', 'SOXX', 'QLD', 'TQQQ', 'USD', 'SOXL', 'PSQ', 'SQQQ', 'BIL']
NOW = dt.datetime.now(dt.timezone.utc)
START = int(dt.datetime(2025, 1, 1, tzinfo=dt.timezone.utc).timestamp())


HOSTS = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com']
NY = ZoneInfo('America/New_York')
# 杠杆 ETF 当日涨跌应接近「倍数 × 标的涨跌」。容差 = 固定值 + 标的涨跌幅，2015 年以来的真实行情没有一天超出。
LEVERAGE = {'QLD': ('QQQ', 2, .015), 'TQQQ': ('QQQ', 3, .02), 'PSQ': ('QQQ', -1, .01), 'SQQQ': ('QQQ', -3, .03),
            'SOXL': ('SOXX', 3, .1), 'USD': ('SOXX', 2, .12)}


def ny_date(stamp):
    return str(dt.datetime.fromtimestamp(stamp, NY).date())


def download(url):
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'})
    with urllib.request.urlopen(req, timeout=30, context=ssl.create_default_context()) as res:
        return json.load(res)['chart']['result'][0]


def parse(symbol, raw, now):
    """Return ({date: bar}, date of a finished last session whose close is missing, or None)."""
    quote = raw['indicators']['quote'][0]
    adj = raw['indicators']['adjclose'][0]['adjclose']
    result, gap = {}, None
    for i, stamp in enumerate(raw['timestamp']):
        date = dt.datetime.fromtimestamp(stamp, NY).date()
        # Reject live/partial bars, including early-close days (conservative 16:00 cutoff).
        # daily-update.mjs replaces closeAt with the real close of an early-close day.
        close_at = dt.datetime.combine(date, dt.time(16), NY)
        if close_at.astimezone(dt.timezone.utc) + dt.timedelta(minutes=30) > now:
            continue
        a, c, v = adj[i], quote['close'][i], quote['volume'][i]
        if a is None or c is None or v is None or not all(math.isfinite(x) for x in [a, c, v]) or min(a, c) <= 0:
            gap = str(date)
            continue
        gap = None
        result[str(date)] = {'adjclose': a, 'close': c, 'volume': v, 'closeAt': close_at.isoformat()}
    if len(result) < 280:
        raise ValueError(symbol + ' warmup is incomplete')
    if gap is None:
        # 雅虎有时整根日线都没给，只在报价里有当天收盘。
        stamp = raw['meta'].get('regularMarketTime')
        if stamp and ny_date(stamp) > max(result):
            close_at = dt.datetime.combine(dt.date.fromisoformat(ny_date(stamp)), dt.time(16), NY)
            if close_at.astimezone(dt.timezone.utc) + dt.timedelta(minutes=30) <= now:
                gap = ny_date(stamp)
    return result, gap


def fill(symbol, bars, date, raw, stored, previous_close=None):
    """Close of a session whose daily bar is empty: the closing quote, else the close this repository stored."""
    last = bars[max(bars)]
    ratio = last['adjclose'] / last['close']
    meta = raw['meta']
    price = meta.get('regularMarketPrice')
    volume = next((v for t, v in zip(raw['timestamp'], raw['indicators']['quote'][0]['volume']) if ny_date(t) == date and v), None)
    close_at = dt.datetime.combine(dt.date.fromisoformat(date), dt.time(16), NY).isoformat()
    bar = {'volume': volume, 'closeAt': close_at}
    if price and price > 0 and meta.get('regularMarketTime') and ny_date(meta['regularMarketTime']) == date:
        # 除息日：雅虎报价里的前收盘已扣掉当日分红，日线历史还没有，按两者之差补回收益。
        ex = 1.0
        if previous_close and ratio > .99999 and .9 < previous_close / last['close'] < .9998:
            ex = previous_close / last['close']
        return {**bar, 'close': price, 'adjclose': price * ratio / ex}, '收盘报价'
    pair = stored.get(symbol)
    if pair:
        change = pair[1] / pair[0]
        return {**bar, 'close': last['close'] * change, 'adjclose': last['adjclose'] * change}, '已存价格'
    return None, None


def stored_changes(date, previous):
    """{symbol: (adjusted close of the previous session, of date)} from the newest evidence file holding both."""
    for path in sorted((ROOT / 'tracking' / 'evidence').glob('*.json'), reverse=True)[:40]:
        rows = {r['date']: r['prices'] for r in json.loads(path.read_text()).get('marketRows', [])}
        if date in rows and previous in rows:
            return {s: (rows[previous][s], rows[date][s]) for s in rows[date] if s in rows[previous]}
    return {}


def fetch(symbol):
    error = None
    for attempt in range(4):
        host = HOSTS[attempt % 2]
        try:
            raw = download('https://' + host + '/v8/finance/chart/' + symbol + '?period1=' + str(START) +
                           '&period2=' + str(int(NOW.timestamp())) + '&interval=1d&events=div%2Csplit')
            bars, gap = parse(symbol, raw, NOW)
            source = None
            if gap:
                previous_close = None
                try:
                    previous_close = download('https://' + host + '/v8/finance/chart/' + symbol + '?range=5d&interval=1h')['meta'].get('previousClose')
                except Exception:
                    pass
                bar, source = fill(symbol, bars, gap, raw, stored_changes(gap, max(bars)), previous_close)
                if bar:
                    bars[gap] = bar
            return symbol, bars, (gap, source) if gap else None
        except Exception as exc:
            error = exc
            if attempt < 3:
                time.sleep(2 ** (attempt // 2))
    raise RuntimeError(symbol + ': ' + str(error))


def inconsistent(series, before, date):
    """Leveraged ETFs whose move on date does not fit their underlying."""
    move = lambda s: series[s][date]['adjclose'] / series[s][before]['adjclose'] - 1
    bad = []
    for symbol, (base, times, tolerance) in LEVERAGE.items():
        if abs(move(symbol) - times * move(base)) > tolerance + abs(move(base)):
            bad.append(symbol)
    if abs(move('BIL')) > .01:
        bad.append('BIL')
    return bad


def build(series, filled, now):
    notes = []
    dates = sorted(series['QQQ'])
    # 最后一天若有 ETF 仍缺价，先只算到前一天，不让整次更新失败。
    newest = max(max(s) for s in series.values())
    if newest not in dates:
        dates.append(newest)
    lacking = [s for s in SYMBOLS if newest not in series[s]]
    if lacking:
        notes.append(newest + ' 缺少收盘价：' + '、'.join(lacking))
        dates.remove(newest)
    elif filled:
        bad = inconsistent(series, dates[-2], dates[-1]) if dates[-1] in {d for d, _ in filled.values()} else []
        if bad:
            notes.append(newest + ' 的备份价格与标的涨跌对不上，未采用：' + '、'.join(bad))
            dates.pop()
    rows = []
    for i, date in enumerate(dates):
        prices, tradable, costs = {}, {}, {}
        for symbol in SYMBOLS:
            source = series[symbol]
            if date not in source:
                raise ValueError(date + ' missing ' + symbol)
            bar = source[date]
            prices[symbol] = bar['adjclose']
            prior = [source[d]['close'] * source[d]['volume'] for d in dates[max(0, i-60):i] if d in source and source[d]['volume'] is not None]
            adv = sum(prior) / len(prior) if len(prior) >= 20 else 0
            tradable[symbol] = symbol == 'BIL' or (i >= 20 and dates[i-20] in source and adv >= 1e7)
            costs[symbol] = 1e-4 if symbol == 'BIL' else 3e-4 if adv >= 5e8 else 8e-4 if adv >= 5e7 else 20e-4
        rows.append({'date': date, 'prices': prices, 'tradable': tradable, 'costs': costs,
                     'closeAt': series['QQQ'][date]['closeAt'], 'priceBasis': 'adjusted'})
    used = {s: list(x) for s, x in filled.items() if x[1] and x[0] == dates[-1]}
    return {'schemaVersion': 1, 'priceBasis': 'adjusted', 'as_of': dates[-1], 'fetchedAt': now.isoformat(),
            'health': {'ok': True, 'filled': used, 'notes': notes}, 'provider': 'Yahoo Finance chart adjclose',
            'qqqClose': {d: series['QQQ'][d]['close'] for d in dates[-5:]}, 'rows': rows}


def main():
    with ThreadPoolExecutor(max_workers=3) as pool:
        fetched = list(pool.map(fetch, SYMBOLS))
    series = {s: bars for s, bars, _ in fetched}
    result = build(series, {s: gap for s, _, gap in fetched if gap}, NOW)
    target = ROOT / '.runtime' / 'market.json'
    target.parent.mkdir(exist_ok=True)
    temp = target.with_suffix('.tmp')
    temp.write_text(json.dumps(result, ensure_ascii=False, separators=(',', ':'), allow_nan=False))
    os.replace(temp, target)
    print(json.dumps({'marketDate': result['as_of'], 'days': len(result['rows']), 'symbols': len(SYMBOLS), 'health': result['health']}, ensure_ascii=False))


if __name__ == '__main__':
    main()
