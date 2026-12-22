"""方案外：黄金、国债单独看更早的历史（不和策略合在一起）。写方案之前看过 1996–2006 年的国债基金和黄金期货，所以真正没看过的是 1995 年以前。
国债：7 年、10 年期国债收益率算出的总回报，各半，日线，1969 年起。黄金：1985 年起只有月度价格（进出口与生产者价格指数）。
超额 = 减去三个月国库券。跌破 200 日线（月度用 10 个月线）就退回国库券，次日（次月）才动。"""

import numpy as np
import pandas as pd

from paths import ROB

F = lambda s: pd.to_numeric(pd.read_csv(f'{ROB}/dl/fred/{s}.csv', index_col=0, parse_dates=True).iloc[:, 0], errors='coerce').dropna()
bill = F('DTB3') / 100


def par(s, years):
    """到期收益率序列 → 平价债券的日回报（票息 + 价格变动，含凸性）"""
    y = F(s) / 100
    a = y.shift(1)
    n, h = 2 * years, a / 2
    dur = (1 - (1 + h) ** -n) / a
    cvx = 2 / a**2 * (1 - (1 + h) ** -n) - 2 * years / (a * (1 + h) ** (n + 1))
    d = y - a
    return a * y.index.to_series().diff().dt.days / 365 - dur * d + 0.5 * cvx * d**2


r = (0.5 * par('DGS7', 7) + 0.5 * par('DGS10', 10)).dropna()
rb = bill.reindex(r.index, method='ffill').shift(1) * r.index.to_series().diff().dt.days / 360
r, rb = r[1:], rb[1:]
x = r - rb
p = (1 + r).cumprod()
on = (p > p.rolling(200).mean()).astype(float).shift(2).fillna(0)
ief = pd.read_csv(f'{ROB}/dl/yahoo/IEF.csv', index_col=0, parse_dates=True).adj.pct_change()
z = pd.concat([r, ief], axis=1, sort=True).dropna()
yr = lambda s: s.mean() * 252
print('核对：算出的国债日回报与 IEF 相关 %.3f，年化差 %+.2f%%（%s 起）' % (z.corr().iloc[0, 1], (yr(z.iloc[:, 0]) - yr(z.iloc[:, 1])) * 100, z.index[0].date()))
print('国债超额（年，百分点）：一直拿着 / 跌破 200 日线退出 / 各自夏普')
for a, b in (('1970', '1981'), ('1982', '1995'), ('1996', '2006'), ('1970', '2006'), ('2007', '2026')):
    s, f = x[a:b], (x * on)[a:b]
    print(f'  {a}–{b}：{yr(s)*100:+.1f} / {yr(f)*100:+.1f} / {s.mean()/s.std()*252**.5:.2f} {f.mean()/f.std()*252**.5:.2f}')

g = pd.read_csv(f'{ROB}/dl/yahoo/GLD.csv', index_col=0, parse_dates=True).adj
mb = (bill.resample('MS').first()).rename('b')
print('黄金超额（年，百分点）：一直拿着 / 跌破 10 个月线退出 / 各自夏普')
G = {}
for nm, s, (a, b) in (('进出口价格指数', F('IQ12260'), ('1985', '2006')), ('生产者价格指数', F('WPU10210501'), ('1985', '2006')), ('GLD 月末', g.resample('ME').last(), ('2007', '2026'))):
    s = s.copy()
    s.index = s.index.to_period('M')
    b_ = mb.copy()
    b_.index = b_.index.to_period('M')
    e = (s.pct_change() - b_.reindex(s.index).shift(1) / 12).dropna()
    o = (s > s.rolling(10).mean()).astype(float).shift(1 if nm.startswith('GLD') else 2).reindex(e.index).fillna(0)
    q, f = e[a:b], (e * o)[a:b]
    G[nm] = (q, f)
    print(f'  {nm} {q.index[0]}~{q.index[-1]}：{q.mean()*1200:+.1f} / {f.mean()*1200:+.1f} / {q.mean()/q.std()*12**.5:.2f} {f.mean()/f.std()*12**.5:.2f}')
mon = lambda s: s.groupby(s.index.to_period('M')).sum()
bs, bf = mon(x), mon(x * on)
print('一半黄金一半国债（月度）：一直拿着 / 跌破均线退出 / 各自夏普、最深回撤（超额累计）')
for nm, (q, f) in G.items():
    i = q.index.intersection(bs.index)
    dd = lambda s: ((1 + s).cumprod() / (1 + s).cumprod().cummax() - 1).min()
    for lo, hi in ((None, None),) + (() if nm.startswith('GLD') else ((None, '1995'), ('1996', None))):
        a, c = (0.5 * q[i] + 0.5 * bs[i])[lo:hi], (0.5 * f[i] + 0.5 * bf[i])[lo:hi]
        g1, g2 = q[i][lo:hi], f[i][lo:hi]
        print(f'  {nm} {a.index[0]}~{a.index[-1]}：{a.mean()*1200:+.1f} / {c.mean()*1200:+.1f} / {a.mean()/a.std()*12**.5:.2f} {c.mean()/c.std()*12**.5:.2f}，{dd(a):.0%} {dd(c):.0%}'
              f'（其中黄金 {g1.mean()*1200:+.1f} / {g2.mean()*1200:+.1f}）')  # fmt: skip
