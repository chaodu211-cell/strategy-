"""A4：从面板的合成段反推合成公式（几倍指数、扣多少利息和费用）。"""

from paths import ROB
import sys
from core import *
import pandas as pd

D = Data()
idx = pd.DatetimeIndex(D.dates)
Y = ROB + '/dl/'
r = lambda s: pd.Series(D.ret[:, D.sym.index(s)], idx)
y = lambda s: pd.read_csv(Y + 'yahoo/' + s + '.csv', index_col=0, parse_dates=True).adj.pct_change().reindex(idx)
fr = (
    lambda s: pd.to_numeric(
        pd.read_csv(Y + 'fred/' + s + '.csv', index_col=0, parse_dates=True).iloc[:, 0], errors='coerce'
    )
    .dropna()
    .reindex(idx.union(pd.date_range('2004-01-01', '2026-12-21')), method='ffill')
    .reindex(idx)
)
for s, b in (('SYN_TQQQ', 'QQQ'), ('SYN_SOXL', 'SOXX')):
    e = r(s) - 3 * r(b)
    z = e.abs() > 0
    print(s, '末个非零日', r(s)[r(s) != 0].index[-1].date())
    m = (idx >= '2005-02-02') & (idx <= '2009-11-30')
    g = pd.Series(np.r_[0, np.diff(idx).astype('timedelta64[D]').astype(int)], idx)
    for nm, x in dict(
        BIL=r('BIL'),
        DTB3=fr('DTB3') / 100 / 252,
        DFF=fr('DFF') / 100 / 252,
        DFF_cal=fr('DFF').shift(1) / 100 / 360 * g,
        DGS3MO=fr('DGS3MO') / 100 / 252,
    ).items():
        X = np.c_[x[m], np.ones(m.sum())]
        c, res, _, _ = np.linalg.lstsq(X, e[m].values, rcond=None)
        f = X @ c
        print(
            '  ',
            nm,
            '系数 %.3f 常数 %.3f bp/日 (%.2f%%/年) 残差std %.3fbp'
            % (c[0], c[1] * 1e4, c[1] * 252 * 100, (e[m] - f).std() * 1e4),
        )
