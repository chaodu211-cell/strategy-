"""A3：面板日收益与 Yahoo 复权价逐日比；逐年交易成本一览。"""

from paths import ROB
import sys
from core import *
import pandas as pd

D = Data()
Y = ROB + '/dl/yahoo/'
idx = pd.DatetimeIndex(D.dates)
print('A3 面板 vs Yahoo 复权（2007-01-03 起；bp）')
for s in ['QQQ', 'SOXX', 'QLD', 'TQQQ', 'USD', 'SOXL', 'BIL']:
    y = pd.read_csv(Y + s + '.csv', index_col=0, parse_dates=True)
    r = y.adj.pct_change().reindex(idx)
    p = pd.Series(D.ret[:, D.sym.index(s)], idx)
    have = (p != 0) & r.notna() & (idx >= '2007-01-04')
    d = (p - r)[have] * 1e4
    big = d[d.abs() > 30]
    print(
        f"{s:5s} n={have.sum()} 中位|差|={d.abs().median():.3f} p99={d.abs().quantile(.99):.2f} 最大={d.abs().max():.1f} 年化差={(np.log1p(p[have]).mean()-np.log1p(r[have]).mean())*252*100:+.3f}%  >30bp: {[(str(k.date()),round(v,1)) for k,v in big.items()][:6]}"
    )
c = pd.DataFrame(D.cost * 1e4, index=idx, columns=D.sym)
print('单边成本bp（年均）')
print(c.groupby(idx.year).mean().round(1)[['TQQQ', 'SYN_TQQQ', 'SOXL', 'SYN_SOXL', 'USD', 'BIL']].to_string())
