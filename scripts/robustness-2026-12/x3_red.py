"""方案外：红点的价值在标定窗前后差这么多，是权重拟合还是时代不同？换权重、去分项后看前/后两段；再逐年看。"""

import sys
from upstream import *
import pandas as pd

D = Data()
E = Engine(D)
U = Up(D)
c = D.idx['2017-10-17'] - D.start
sh = lambda x: x.mean() / x.std(ddof=1) * 252**0.5


def two(p=None, S=None):
    m = E.run(p, S=S, full=True)
    r = m['nav'][1:] / m['nav'][:-1] - 1
    return sh(r[:c]), sh(r[c:]), np.log1p(r[:c]).mean() * 252, np.log1p(r[c:]).mean() * 252, m


z = two(dict(on_red=0, on_red_ad=0))
print('没有红点        前 %.2f 后 %.2f  g %.3f / %.3f' % z[:4])


def line(n, S, p=None):
    t = two(p, S)
    r = slice(D.start, D.sig_end + 1)
    a = (S['red'] | S['red_ad'])[r]
    k = c
    print(
        f"{n:22s} 前 {t[0]:.2f}({t[0]-z[0]:+.2f}) 后 {t[1]:.2f}({t[1]-z[1]:+.2f})  Δg {t[2]-z[2]:+.3f} / {t[3]-z[3]:+.3f}  红点天数 前{a[:k].sum()} 后{a[k:].sum()}"
    )


W0 = {k: UB[k] for k in ('w_narrow', 'w_top2', 'w_lev', 'w_vix', 'w_share')}
line('现行权重 1:2:3:2:1', U.signals())
line('五项等权', U.signals({k: 1.0 for k in W0}))
for k in W0:
    line('去掉 ' + k, U.signals({k: 0.0}))
for k in W0:
    line('只用 ' + k, U.signals({q: (1.0 if q == k else 0.0) for q in W0}))
rng = np.random.default_rng(20261222)
X = []
for _ in range(200):
    w = rng.dirichlet(np.ones(5))
    t = two(None, U.signals(dict(zip(W0, w))))
    X.append((t[0] - z[0], t[1] - z[1]))
X = np.array(X)
print(
    '随机权重 ×200：前 中位 %+.2f [5%% %+.2f, 95%% %+.2f] 为正 %.0f%%；后 中位 %+.2f [%+.2f, %+.2f] 为正 %.0f%%'
    % (
        np.median(X[:, 0]),
        *np.quantile(X[:, 0], [0.05, 0.95]),
        100 * (X[:, 0] > 0).mean(),
        np.median(X[:, 1]),
        *np.quantile(X[:, 1], [0.05, 0.95]),
        100 * (X[:, 1] > 0).mean(),
    )
)
b = two()[4]
o = z[4]
d = pd.Series(
    np.log(b['nav'][1:] / b['nav'][:-1]) - np.log(o['nav'][1:] / o['nav'][:-1]),
    pd.DatetimeIndex(D.dates[D.start + 1 :]),
)
print('红点两档逐年对数贡献（有−无）：', {int(y): round(float(v), 2) for y, v in d.groupby(d.index.year).sum().items()})
json.dump(
    dict(rand=X.tolist(), year={int(y): float(v) for y, v in d.groupby(d.index.year).sum().items()}),
    open(W + '/x3.json', 'w'),
)
for cut in ('2014-12-31', '2016-12-30', '2019-12-31'):
    k = D.idx[cut] - D.start
    f = lambda m: (sh((m['nav'][1:] / m['nav'][:-1] - 1)[:k]), sh((m['nav'][1:] / m['nav'][:-1] - 1)[k:]))
    a, q = f(b), f(o)
    print('换切点', cut, '红点 Δ夏普 前 %+.2f 后 %+.2f' % (a[0] - q[0], a[1] - q[1]))
