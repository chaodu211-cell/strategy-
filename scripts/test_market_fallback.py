"""价格备份：最后一根日线为空时的补价、除息、核对与退回。"""
import datetime as dt
import importlib.util
from pathlib import Path

spec = importlib.util.spec_from_file_location('market', Path(__file__).with_name('fetch-forward-market.py'))
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
NOW = dt.datetime(2026, 12, 23, 13, tzinfo=dt.timezone.utc)
DAYS = [d for d in (dt.date(2025, 10, 1) + dt.timedelta(i) for i in range(448)) if d.weekday() < 5]   # 至 2026-12-22
stamp = lambda d, h=9, mi=30: int(dt.datetime.combine(d, dt.time(h, mi), m.NY).timestamp())


def raw(last=None, quote=None, drop=False):
    days = DAYS[:-1] if drop else DAYS
    closes = [100.0] * (len(days) - (0 if drop else 1)) + ([] if drop else [last])
    return {'timestamp': [stamp(d) for d in days], 'meta': {'regularMarketPrice': quote, 'regularMarketTime': stamp(DAYS[-1], 16, 0)},
            'indicators': {'quote': [{'close': closes, 'volume': [10**9] * len(days)}], 'adjclose': [{'adjclose': closes}]}}


assert str(DAYS[-1]) == '2026-12-22'
bars, gap = m.parse('QQQ', raw(101.0, 101.0), NOW)
assert gap is None and bars['2026-12-22']['close'] == 101.0
bars, gap = m.parse('QQQ', raw(None, 98.0), NOW)
assert gap == '2026-12-22' and gap not in bars
bar, source = m.fill('QQQ', bars, gap, raw(None, 98.0), {}, 100.0)
assert source == '收盘报价' and bar['adjclose'] == 98.0 and bar['volume'] == 10**9
# 整根日线都没有，报价里有。
assert m.parse('QQQ', raw(None, 98.0, drop=True), NOW)[1] == '2026-12-22'
# 当天还没收盘的报价不能当收盘价。
early = dt.datetime(2026, 12, 22, 18, tzinfo=dt.timezone.utc)
assert m.parse('QQQ', raw(None, 98.0), early)[1] is None and m.parse('QQQ', raw(None, 98.0, drop=True), early)[1] is None
# 除息日：前收盘 100 扣息后 99.7，当日收 99.72，实际收益 +0.02%。
bar, _ = m.fill('BIL', bars, gap, raw(None, 99.72), {}, 99.7)
assert abs(bar['adjclose'] / 100 - 99.72 / 99.7) < 1e-12
# 报价已是下一交易日的，用本仓库存过的涨跌。
later = raw(None, 105.0)
later['meta']['regularMarketTime'] = stamp(dt.date(2026, 12, 23), 10, 0)
bar, source = m.fill('QQQ', bars, gap, later, {'QQQ': (50.0, 49.0)})
assert source == '已存价格' and abs(bar['adjclose'] - 98) < 1e-9
assert m.fill('QQQ', bars, gap, later, {}) == (None, None)


def market(moves, missing=(), filled=True):
    series = {}
    for s in m.SYMBOLS:
        series[s] = {d: dict(b) for d, b in bars.items()}
        if s not in missing:
            series[s][gap] = {'adjclose': 100 * (1 + moves[s]), 'close': 100 * (1 + moves[s]), 'volume': 10**9, 'closeAt': gap + 'T16:00:00-05:00'}
    return m.build(series, {s: (gap, '收盘报价') for s in m.SYMBOLS} if filled else {}, NOW)


good = {'QQQ': -.01, 'SOXX': -.03, 'QLD': -.02, 'TQQQ': -.03, 'USD': -.06, 'SOXL': -.09, 'PSQ': .01, 'SQQQ': .03, 'BIL': 0}
assert market(good)['as_of'] == gap and len(market(good)['health']['filled']) == 9
out = market({**good, 'TQQQ': .03})
assert out['as_of'] == '2026-12-21' and 'TQQQ' in out['health']['notes'][0]
out = market(good, missing=['SOXL'])
assert out['as_of'] == '2026-12-21' and 'SOXL' in out['health']['notes'][0]
print('market fallback tests passed')
