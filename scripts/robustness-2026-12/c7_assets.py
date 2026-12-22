"""标的替换：轮动对象 SOXX 换成别的 ETF（统一用公式合成 3 倍、8bp 成本，口径一致），以及底仓 QQQ 换掉。"""

from paths import ROB
import sys
from core import *
import pandas as pd

Y = ROB + '/dl/'
D = Data()
idx = pd.DatetimeIndex(D.dates)
J = D.sym.index
tb = (
    pd.to_numeric(pd.read_csv(Y + 'fred/DTB3.csv', index_col=0, parse_dates=True).iloc[:, 0], errors='coerce')
    .dropna()
    .reindex(idx.union(pd.date_range('2004-01-01', '2026-12-21')), method='ffill')
    .reindex(idx)
    .values
    / 100
    / 252
)


def px(k):
    return (
        pd.read_csv(Y + f'yahoo/{k}.csv', index_col=0, parse_dates=True)
        .adj.reindex(idx)
        .ffill(limit=5)
        .pct_change(fill_method=None)
    )


def mk(a='QQQ', x='SOXX'):
    D2 = Data()
    ra = px(a).values if a != 'QQQ' else D.rq
    rx = px(x).values if x != 'SOXX' else D.rx
    ra = np.where(np.isfinite(ra), ra, D.rq)
    rx = np.where(np.isfinite(rx), rx, ra)
    D2.ret[:, J('QQQ')] = ra
    D2.ret[:, J('SOXX')] = rx
    D2.ret[:, J('SYN_TQQQ')] = 3 * ra - 2 * tb - 0.0291 / 252
    D2.ret[:, J('SYN_SOXL')] = 3 * rx - 2 * tb - 0.0291 / 252
    D2.tool = np.c_[np.full(D.n, J('SYN_TQQQ')), np.full(D.n, J('SYN_SOXL'))]
    D2.cost[:, J('SYN_TQQQ')] = 0.0005
    D2.cost[:, J('SYN_SOXL')] = 0.0008
    D2.set_prices(ra, rx, D.rb)
    return D2


f = lambda m: '年化%5.1f%% 回撤%5.1f%% 夏普%.3f' % (m['cagr'] * 100, m['mdd'] * 100, m['sharpe'])
mid = D.idx['2016-12-30'] - D.start


def hs(m):
    r = m['nav'][1:] / m['nav'][:-1] - 1
    g = lambda x: x.mean() / x.std(ddof=1) * 252**0.5
    return g(r[:mid]), g(r[mid:])


R = {}
C = [
    'SOXX',
    'SMH',
    'XLK',
    'VGT',
    'IYW',
    'IGV',
    'XLF',
    'XLE',
    'XLV',
    'XLI',
    'XLY',
    'XLP',
    'XLU',
    'XLB',
    'IBB',
    'XBI',
    'OIH',
    'XHB',
    'ITB',
    'XRT',
    'IYT',
    'KRE',
    'KBE',
    'IYR',
    'IYZ',
    'GDX',
    'IWM',
    'MDY',
    'SPY',
    'EFA',
    'EEM',
    'EWJ',
    'FXI',
    'EWZ',
    'EWG',
    'EWT',
]
for x in C:
    m = Engine(mk('QQQ', x)).run(full=True)
    R[x] = (m, (m['sel'][D.start :] == 1).mean(), hs(m))
q = Engine(mk()).run(dict(on_mom=0), full=True)
print('只做 QQQ（同口径）', f(q), '前/后半 %.2f/%.2f' % hs(q))
o = sorted(R, key=lambda k: -R[k][0]['sharpe'])
print('轮动对象 按夏普排（共%d）' % len(o))
for i, k in enumerate(o, 1):
    m, w, h = R[k]
    print(f'{i:2d} {k:5s}', f(m), f'持有占比{w:.0%} 前/后半 {h[0]:.2f}/{h[1]:.2f}')
bs = q['sharpe']
print(
    '比只做 QQQ 好的个数',
    sum(R[k][0]['sharpe'] > bs for k in C),
    '/',
    len(C),
    ' 夏普中位 %.3f' % np.median([R[k][0]['sharpe'] for k in C if k not in ('SOXX', 'SMH')]),
)
json.dump(
    {k: [float(R[k][0][z]) for z in ('cagr', 'mdd', 'sharpe')] for k in R}
    | {'QQQ': [float(q[z]) for z in ('cagr', 'mdd', 'sharpe')]},
    open(W + '/assets.json', 'w'),
)
print('--- 底仓换掉（轮动仍为 SOXX / 不轮动）')
for a in ('QQQ', 'SPY', 'XLK', 'VGT', 'IWM', 'MDY', 'EFA', 'EEM', 'EWJ', 'FTSE', 'N225'):
    try:
        m = Engine(mk(a, 'SOXX')).run()
        n = Engine(mk(a, 'SOXX')).run(dict(on_mom=0))
        r = px(a)
        n1 = (1 + r[idx >= '2007-01-04'].fillna(0)).prod() ** (365.25 / 7292) - 1
        print(f'{a:5s} 轮动SOXX', f(m), '| 不轮动', f(n), '| 自身买入持有年化 %.1f%%' % (n1 * 100))
    except Exception as e:
        print(a, 'err', str(e)[:80])
