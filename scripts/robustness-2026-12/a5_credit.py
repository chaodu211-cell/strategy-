"""A5：CCC、BB、GFSI、盈利修正零点、DGS30 从各仓库原始数据重算，与面板逐日比。"""

from paths import ROB
import sys
from core import *
from ups_credit import *

D = Data()
C = Credit()
c = C.to_panel(D, U0)
s = D.start
for k in ('top', 'stress', 'above'):
    d = np.flatnonzero((c[k] != D.S[k]) & (np.arange(D.n) <= D.sig_end))
    print(
        'CCC',
        k,
        '面板',
        int(D.S[k][s : D.sig_end + 1].sum()),
        '重算',
        int(c[k][s : D.sig_end + 1].sum()),
        '不同天数：2007 起',
        int((d >= s).sum()),
        '以前',
        int((d < s).sum()),
    )
obs = pd.DatetimeIndex([pd.NaT if o is None else o for o in D.obs])
j = C.dates.searchsorted(pd.DatetimeIndex(D.dates)) - 1
print('CCC 观测日=前一纳指交易日 不符天数', int(sum(o == o and o != C.dates[i] for o, i in zip(obs, j) if i >= 0)))
bb = ser(R + 'ccc-spread/data/bb_oas.csv')
print(
    'BB 资产 vs 仓库 CSV 不同值',
    sum(abs(bb.get(pd.Timestamp(k), np.nan) - v) > 1e-9 for k, v in D.bb.items()),
    len(D.bb),
    len(bb),
)
G = Gfsi()
b, r = G.events(U0)
print('GFSI 重算底部', [str(x.date()) for x in b])
print('  85%新增', [str(x.date()) for x in r])
print('  面板 events', sorted(D.raw['gfsi']['events']), 'restarts', list(D.raw['gfsi']['restarts']))
V = Revision()
print('零点 发布周度', V.events(U0, D.rz))
print('  资产 events', D.raw['rzEvents'])
print('  从周报重算', V.events(U0))
x, a = V.series(13, 8)
w = {r[0]: r for r in D.rz}
dx = [
    (str(d.date()), round(x[d], 2), w[str(d.date())][1])
    for d in x.index
    if str(d.date()) in w
    and w[str(d.date())][1] is not None
    and not np.isnan(x[d])
    and abs(x[d] - w[str(d.date())][1]) > 0.02
]
print('  x13 不同周', len(dx), dx[:5])
f = ser(ROB + '/dl/fred/DGS30.csv')
q = [
    (str(d), v, round(f.get(pd.Timestamp(d), np.nan) * 100))
    for d, v in zip(D.dates, D.dgs)
    if not np.isnan(v) and pd.Timestamp(d) in f.index and abs(v - f[pd.Timestamp(d)] * 100) > 0.51
]
print(
    'DGS30 与今日 FRED 不同',
    len(q),
    q[:5],
    '缺值行',
    int(np.isnan(D.dgs).sum()),
    [str(d) for d in D.dates[np.isnan(D.dgs)]][:12],
)
