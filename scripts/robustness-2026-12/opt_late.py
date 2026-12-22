"""方案外：GFSI、vix反转 的数据迟到时，哪些日子其实不用等。
GFSI 的必要条件是纳指 20 天跌幅达到 8%；vix反转 的必要条件是 126 个交易日内有还没被解除的实心蓝点。"""

from core import *
import pandas as pd
from upstream import Up, UB

D = Data()
U = Up(D)
px = U.gf.px
drop = (px.pct_change(20) * 100).reindex(pd.DatetimeIndex(D.dates)).values
a, b = D.start, D.sig_end + 1
need_g = ~(drop > -UB['gf_r'])
S = U.signals()
g = np.flatnonzero(S['gfsi'][a:b]) + a
v = np.flatnonzero(S['tri'][a:b]) + a
need_v = np.zeros(D.n, bool)
open_ = -(10**9)
for t in range(D.n):
    if t and S['tri'][t - 1]:
        open_ = -(10**9)
    if S['blue'][t]:
        open_ = t
    need_v[t] = t - open_ <= int(UB['vx_window'])
print('核对：GFSI 每次触发当天必要条件都成立', bool(need_g[g].all()), len(g), '次；vix反转', bool(need_v[v].all()), len(v), '次')
n = b - a
print(f'要等 GFSI 的日子 {need_g[a:b].mean():.1%}；要等 vix反转 的日子 {need_v[a:b].mean():.1%}；至少一个 {(need_g | need_v)[a:b].mean():.1%}（共 {n} 天）')
t = D.n - 1
last_blue = np.flatnonzero(S['blue'][: D.sig_end + 1])[-1]
print(D.dates[t], '纳指 20 天', round(float(drop[t]), 2), '% → 要等 GFSI：', bool(need_g[t]), '| 最近实心蓝点', D.dates[last_blue], '→ 要等 vix反转：', bool(need_v[D.sig_end]))
for y in (2026,):
    m = D.dates[a:b].astype('datetime64[Y]').astype(int) + 1970 == y
    print(y, f'GFSI {need_g[a:b][m].mean():.1%} vix反转 {need_v[a:b][m].mean():.1%}')
json.dump(dict(gfsi=float(need_g[a:b].mean()), vix=float(need_v[a:b].mean()), any=float((need_g | need_v)[a:b].mean())), open(W + '/opt_late.json', 'w'))
