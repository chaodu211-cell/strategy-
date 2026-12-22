"""2007 年以前：价格类模块放到 NDX/SOX，信用规则用 Baa−10Y。参数全部不动。"""

from paths import ROB
import sys
from core import *
import pandas as pd, ups_credit as C

Y = ROB + '/dl/'
ry = lambda k, c='close': pd.read_csv(Y + f'yahoo/{k}.csv', index_col=0, parse_dates=True)[c]
fr = lambda k: pd.to_numeric(
    pd.read_csv(Y + 'fred/' + k + '.csv', index_col=0, parse_dates=True).iloc[:, 0], errors='coerce'
).dropna()


class Old:
    """与 Data 同接口的小面板：列 = 指数Q, 指数X, 3倍Q, 3倍X, 现金"""

    def __init__(s, a, x, start, end, cost=0.0005):
        i = a.index[(a.index >= start) & (a.index <= end)]
        s.dates = i.values.astype('datetime64[D]')
        s.n = n = len(i)
        pa = a.reindex(i)
        px = x.reindex(i) if x is not None else pa * np.nan
        ra = pa.pct_change().fillna(0).values
        rx = px.pct_change(fill_method=None).values
        rx = np.where(np.isfinite(rx), rx, ra)
        f = fr('DTB3').reindex(i.union(fr('DTB3').index)).ffill().reindex(i).values / 100 / 252
        s.ret = np.c_[ra, rx, 3 * ra - 2 * f - 0.0291 / 252, 3 * rx - 2 * f - 0.0291 / 252, f]
        s.lev = np.array([1, 1, 3, 3, 0.0])
        s.sym = ['Q', 'X', 'Q3', 'X3', 'BIL']
        s.b = 4
        s.q = 0
        s.x = 1
        s.cost = np.tile([0, 0, cost, cost, 0.0001], (n, 1))
        s.tool = np.tile([2, 3], (n, 1))
        s.set_prices = lambda rq, rx, rb: Data.set_prices(s, rq, rx, rb)
        s.set_prices(ra, rx, f)
        g = fr('DGS30') * 100
        s.dgs = g.reindex(i).values
        m = s.dates.astype('datetime64[M]').astype(int)
        s.mstart = np.r_[True, m[1:] != m[:-1]]
        wk = (s.dates.astype(int) + 3) // 7
        s.wstart = np.r_[True, wk[1:] != wk[:-1]]
        s.days = np.r_[0, np.diff(s.dates).astype(int)].astype(float)
        s.sig_end = n - 1
        s.start = 0
        z = np.zeros(n, bool)
        s.S = {k: z.copy() for k in ('red', 'red_ad', 'blue', 'yellow', 'top', 'stress', 'above', 'tri', 'gfsi')}
        s.S['rzwin'] = z
        s.S['bbconf'] = np.ones(n, bool)
        s.S['bbfall'] = z
        s.rzwin = z
        s.bbconf = ~z
        s.bbfall = z
        s.tdc = np.full(n, np.nan)
        s.idx = {str(d): k for k, d in enumerate(s.dates)}
        pk = pd.Series(pa.values).rolling(252, min_periods=60).max().values
        s.dd52 = pa.values / pk - 1
        s.i = i

    def credit(s, ser, nas, lag=1):
        cr = C.Credit(ser, nas)
        f = cr.to_panel(s, dict(C.U0, ccc_lag=lag))
        s.S.update(f)


def f(m):
    return '年化%6.1f%% 回撤%6.1f%% 夏普%.2f' % (m['cagr'] * 100, m['mdd'] * 100, m['sharpe'])


ndx, sox = ry('NDX'), ry('SOX')
nas = ry('IXIC')
baa = fr('BAA10Y')
OFF = dict(on_cap=0, on_gfsi_above=0, on_bbconf=0, on_release=0)


def go(D, t0, p, t1=None):
    a = int(np.searchsorted(D.dates, np.datetime64(t0)))
    return Engine(D).run(
        dict(OFF, **p), start=a, end=(int(np.searchsorted(D.dates, np.datetime64(t1), 'right')) - 1 if t1 else None)
    )


if __name__ == '__main__':
    print('=== 1996-01 ~ 2006-12，NDX/SOX 指数（不含分红），3倍用合成公式')
    D = Old(ndx, sox, '1994-05-04', '2006-12-29')
    N = dict(on_gate=0, on_mom=0)
    D.credit(baa, nas)
    for nm, p in (
        ('NDX 恒定3倍', dict(N, on_top=0, on_stress=0, on_above=0)),
        ('+动量轮动 SOX', dict(on_gate=0, on_weak=0, on_bond=0, on_top=0, on_stress=0, on_above=0)),
        ('+走弱确认+长债', dict(on_gate=0, on_top=0, on_stress=0, on_above=0)),
        ('只有熊市闸门', dict(on_mom=0, on_top=0, on_stress=0, on_above=0)),
        ('闸门+轮动', dict(on_top=0, on_stress=0, on_above=0)),
        ('只有信用规则(Baa−10Y)', N),
        ('闸门+轮动+信用规则', {}),
        ('闸门+信用规则', dict(on_mom=0)),
    ):
        print(
            f'{nm:20s} 全段',
            f(go(D, '1996-01-02', p)),
            '| 96-99',
            f(go(D, '1996-01-02', p, '1999-12-31')),
            '| 00-02',
            f(go(D, '2000-01-03', p, '2002-12-31')),
            '| 03-06',
            f(go(D, '2003-01-02', p)),
        )
    w = 1 + D.ret[int(np.searchsorted(D.dates, np.datetime64('1996-01-02'))) + 1 :, 0]
    print(
        'NDX 1倍',
        '年化%.1f%% 回撤%.1f%%'
        % (
            (np.prod(w) ** (252 / len(w)) - 1) * 100,
            (np.cumprod(w) / np.maximum.accumulate(np.cumprod(w)) - 1).min() * 100,
        ),
    )
    print('=== 1988-01 ~ 2006-12，仅 NDX（无 SOX），信用规则 Baa−10Y')
    D = Old(ndx, None, '1986-01-02', '2006-12-29')
    D.credit(baa, nas)
    for nm, p in (
        ('NDX 恒定3倍', dict(N, on_top=0, on_stress=0, on_above=0)),
        ('只有熊市闸门', dict(on_mom=0, on_top=0, on_stress=0, on_above=0)),
        ('只有信用规则', N),
        ('闸门+信用规则', dict(on_mom=0)),
    ):
        print(f'{nm:20s}', f(go(D, '1988-01-04', p)))
    print('=== 同样模块在 2007 以后（同口径合成，对照）')
    D = Old(ndx, sox, '2005-01-03', '2026-12-21')
    D.credit(baa, nas)
    for nm, p in (
        ('NDX 恒定3倍', dict(N, on_top=0, on_stress=0, on_above=0)),
        ('只有熊市闸门', dict(on_mom=0, on_top=0, on_stress=0, on_above=0)),
        ('闸门+轮动', dict(on_top=0, on_stress=0, on_above=0)),
        ('只有信用规则(Baa−10Y)', N),
        ('闸门+轮动+信用规则', {}),
    ):
        print(f'{nm:20s}', f(go(D, '2007-01-03', p)))
    D.credit(C.ser(C.R + 'ccc-spread/data/ccc_oas.csv'), nas)
    print('只有信用规则(CCC)    ', f(go(D, '2007-01-03', N)))
    print('闸门+轮动+CCC        ', f(go(D, '2007-01-03', {})))
