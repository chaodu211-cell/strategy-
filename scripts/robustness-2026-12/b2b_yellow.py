"""查 B2 自检里黄点差的 2 天；另测「新成员满 30 个交易日才计入」的实时口径（方案外）。"""

import sys
import b2_members as Q
from b2_members import *

D = Data()
E = Engine(D)
U = Up(D)
T = Q.tdc_parts()
t0 = U.bw.tdc.copy()
S0 = U.signals()
install(U, factors(np.arange(m), T))
S = U.signals()
df = np.flatnonzero(S['yellow'] != S0['yellow'])
print('黄点差异日', [(str(D.dates[i]), bool(S0['yellow'][i]), bool(S['yellow'][i])) for i in df])
x = pd.Series(U.bw.tdc, U.bw.tidx)
y = pd.Series(t0, U.bw.tidx)
d = (x - y).dropna()
d = d[d.index >= '2007']
print(
    'TDC 重算 − 原值：|差| 中位 %.4f p99 %.3f 最大 %.3f 于 %s'
    % (d.abs().median(), d.abs().quantile(0.99), d.abs().max(), d.abs().idxmax().date())
)
for i in df:
    w = slice(max(0, i - 3), i + 3)
    print(
        str(D.dates[i]),
        '原',
        np.round(y.reindex(pd.DatetimeIndex(D.dates[w])).values, 2),
        '重算',
        np.round(x.reindex(pd.DatetimeIndex(D.dates[w])).values, 2),
    )
r = slice(D.start, D.sig_end + 1)
mm = E.run(S=S)
print('不抽股时过 Exeter：%.1f%%/%.1f%%/%.3f' % (mm['cagr'] * 100, mm['mdd'] * 100, mm['sharpe']))
# 实时口径：每个成员进入指数后满30个在册交易日才计入（TDC 不受影响，仍按原口径）
seen = np.cumsum(AC, axis=0)
keep = AC & ((seen > 30) | (np.arange(n)[:, None] < 60))
Q.AC = keep
C2 = np.where(keep, CL, np.nan)
Q.MA20 = roll(C2, 20, 'mean')
Q.ABV = C2 > Q.MA20
Q.MOK = ~np.isnan(Q.MA20)
F = list(Q.factors(np.arange(m), T))
install(U, F)
U.bw.tdc = t0.copy()
U.c.clear()
S = U.signals()
mm = E.run(S=S)
print(
    '新成员满30日才计入：%.1f%%/%.1f%%/%.3f' % (mm['cagr'] * 100, mm['mdd'] * 100, mm['sharpe']),
    '信号变动天数',
    {k: int((S[k] != S0[k])[r].sum()) for k in ('red', 'red_ad', 'blue', 'yellow', 'tri')},
)
