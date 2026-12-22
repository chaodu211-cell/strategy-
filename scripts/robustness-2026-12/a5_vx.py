"""A5：vix反转从 Cboe 合约结算价重算期限结构和事件；换期限腿、换连续天数时事件怎么变。"""

from paths import ROB
import sys
from core import *
import ups_bw as B, vx, pandas as pd

D = Data()
M = B.BW()
K = vx.curve(M.dates)
K.to_pickle(W + 'vx_curve.pkl')
s41 = (K[4] - K[1]).round(6)
h = B.s41_repo()
a = pd.Series(h)
b = s41.reindex(a.index)
d = (a - b).abs()
print(
    '仓库记录',
    len(a),
    '能对上',
    int(b.notna().sum()),
    '差>0.011:',
    int((d > 0.011).sum()),
    d[d > 0.011].round(3).head(12).to_dict(),
    '缺:',
    list(a.index[b.isna()])[:10],
)
print(
    'S41 覆盖',
    s41['2006-10-23':].notna().mean().round(4),
    '缺的日子',
    list(s41['2007-01-03':].index[s41['2007-01-03':].isna()])[:20],
    len(s41['2007-01-03':].index[s41['2007-01-03':].isna()]),
)
bl = M.blue(B.U0)[0]
full = s41.values.copy()
ev = B.release(bl, full, 3, 126)
print('全序列重算事件', [M.dates[i] for i in ev])
M.set_s41(h)
print('仓库历史重算事件', [M.dates[i] for i in M.triangle(B.U0, bl)])
for p in (1, 2, 3, 4, 5, 7, 10):
    print('连续', p, '天为正 →', [M.dates[i] for i in B.release(bl, full, p, 126)])
for x, y in ((2, 1), (3, 1), (4, 1), (5, 1), (6, 1), (4, 2), (7, 4)):
    v = (K[x] - K[y]).values
    print(f'S{x}{y} →', [M.dates[i] for i in B.release(bl, v, 3, 126)])
v3 = pd.read_csv(ROB + '/dl/yahoo/VIX3M.csv', index_col=0).close
v = pd.Series(M.vix, M.dates)
sp = (v3 - v).reindex(M.dates)
print('现货 VIX3M−VIX →', [M.dates[i] for i in B.release(bl, sp.values, 3, 126)])
for w in (63, 94, 126, 189, 252):
    print('蓝点有效期', w, [M.dates[i] for i in B.release(bl, full, 3, w)].__len__())
