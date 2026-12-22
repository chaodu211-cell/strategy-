"""C5：不同起点、滚动窗口、分段；按状态拆收益；蓝点信号整个消失的情形。"""

import sys
from upstream import *
import pandas as pd

D = Data()
E = Engine(D)
b = E.run(full=True)
s = lambda m: '年化%5.1f%% 回撤%5.1f%% 夏普%.3f' % (m['cagr'] * 100, m['mdd'] * 100, m['sharpe'])
print('蓝点：只去掉抄底规则', s(E.run(dict(on_blue=0))))
S = dict(D.S, blue=np.zeros(D.n, bool))
print('蓝点：信号整个消失（不再解黄锁；三角保留）', s(E.run(S=S)))
S = dict(D.S, blue=np.zeros(D.n, bool), tri=np.zeros(D.n, bool))
print('蓝点信号消失 + 由它派生的 vix反转也消失', s(E.run(S=S)))
S = dict(D.S, yellow=np.zeros(D.n, bool), blue=np.zeros(D.n, bool))
print('黄点、蓝点都消失', s(E.run(S=S)))
print('--- 不同起点到今天')
for y in range(2007, 2026, 1):
    i = int(np.searchsorted(D.dates, np.datetime64(f'{y}-01-01')))
    if i < D.start:
        i = D.start
    m = E.run(start=i)
    q = np.cumprod(1 + np.r_[0, D.rq[i + 1 :]])
    print(
        y,
        s(m),
        '| QQQ 年化%.1f%%' % ((q[-1] ** (365.25 / (D.dates[-1] - D.dates[i]).astype(int)) - 1) * 100),
        end='   ' if y % 2 else '\n',
    )
print()
nav = pd.Series(b['nav'], pd.DatetimeIndex(D.dates[D.start :]))
q = pd.Series(np.cumprod(1 + np.r_[0, D.rq[D.start + 1 :]]), nav.index)
tq = pd.Series(
    np.cumprod(
        1
        + np.r_[
            0,
            np.where(
                D.ret[:, D.sym.index('TQQQ')] != 0, D.ret[:, D.sym.index('TQQQ')], D.ret[:, D.sym.index('SYN_TQQQ')]
            )[D.start + 1 :],
        ]
    ),
    nav.index,
)
for w, n in ((252, '1年'), (504, '2年'), (756, '3年'), (1260, '5年')):
    a = (nav / nav.shift(w)) ** (252 / w) - 1
    c = (q / q.shift(w)) ** (252 / w) - 1
    a, c = a.dropna(), c.dropna()
    print(
        f'滚动{n}: 年化最差 {a.min():.1%}（截至 {a.idxmin().date()}） 中位 {a.median():.1%}  为负 {(a<0).mean():.1%}  跑输QQQ {(a<c).mean():.1%}'
    )
r = nav.pct_change().dropna()


def seg(a, z):
    x = r[a:z]
    qq = q.pct_change()[a:z]
    n = (1 + x).cumprod()
    return '年化%6.1f%% 夏普%.2f 回撤%.1f%% | QQQ %.1f%%' % (
        (n.iloc[-1] ** (252 / len(x)) - 1) * 100,
        x.mean() * 252**0.5 / x.std(),
        ((n / n.cummax() - 1).min()) * 100,
        ((1 + qq).prod() ** (252 / len(qq)) - 1) * 100,
    )


print('--- 分段')
for a, z, n in (
    ('2007-01-04', '2009-03-09', '金融危机'),
    ('2009-03-10', '2012-12-31', '修复期'),
    ('2013-01-01', '2016-12-31', '慢牛'),
    ('2017-01-01', '2019-12-31', '2017-19'),
    ('2020-01-01', '2021-12-31', '疫情'),
    ('2022-01-01', '2022-12-31', '加息熊'),
    ('2023-01-01', '2025-12-31', 'AI牛'),
    ('2026-01-01', '2026-12-21', '2026'),
    ('2007-01-04', '2025-12-31', '去掉2026'),
    ('2007-01-04', '2017-10-17', 'best-weights 标定窗之前'),
    ('2017-10-18', '2026-12-21', '标定窗及以后'),
    ('2026-10-23', '2026-12-21', '冻结区间之后'),
):
    print(f'{n:14s}', seg(a, z))
sel = pd.Series(b['sel'], pd.DatetimeIndex(D.dates))
w = pd.Series(b['win'], pd.DatetimeIndex(D.dates))[nav.index]
h = pd.DataFrame(b['hold'], nav.index)
nm = ['红', '空心红', '蓝', '黄', '见顶', '压力', '高于', '三角', 'GFSI', '常态']
lr = np.log1p(r)
st = w.shift(1).reindex(lr.index)
print('--- 按收盘前一日的状态拆对数收益（占比为天数）')
for k in (-1, 0, 1, 2, 3, 4, 5, 6, 7, 8):
    m = st == k
    print(
        f'{nm[k]:4s} 天数{m.mean():5.1%} 对数收益合计{lr[m].sum():6.2f} 占{lr[m].sum()/lr.sum():6.1%} 年化夏普{r[m].mean()/r[m].std()*252**.5 if m.sum()>5 and r[m].std()>0 else 0:.2f} 平均敞口{h[0].shift(1).reindex(lr.index)[m].mean():.2f}'
    )
print('SOXX 天数', (sel[nav.index] == 1).mean().round(3))
