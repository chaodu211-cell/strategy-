"""E2 上游断更：断更期间目标停在断更前；另用账本里真实的「成交日−信号日」序列做块抽样。"""

import sys
from core import *

D = Data()
E = Engine(D)
b = E.run(full=True)
tg = E.targets(dict(BASE))
rng = np.random.default_rng(20261222)
n = D.n
O = {}


def ix_run(ix):
    return E.run(tg=tuple(x[ix] for x in tg))


def rep(nm, X):
    X = np.array(X)
    O[nm] = X.tolist()
    print(
        f"{nm:36s} 夏普 中位{np.median(X[:,0]):.3f} 5%{np.quantile(X[:,0],.05):.3f} 最低{X[:,0].min():.3f} | 回撤 中位{np.median(X[:,1])*100:.0f}% 5%{np.quantile(X[:,1],.05)*100:.0f}% 最差{X[:,1].min()*100:.0f}% | 年化中位{np.median(X[:,2])*100:.0f}%"
    )


f = lambda m: (m['sharpe'], m['mdd'], m['cagr'])
for L in (3, 5, 10, 20):
    for per in (2, 6, 12):
        X = []
        for _ in range(300):
            ix = np.arange(n)
            k = rng.poisson(per * (n - D.start) / 252)
            for a in np.sort(rng.integers(D.start, n - L, k)):
                ix[a : a + L] = ix[a - 1]
            X.append(f(ix_run(ix)))
        rep(f'每年断更 {per} 次、每次 {L} 天', X)
T = json.load(open(W + '/e1_chain.json'))
lag = np.array([x['lag'] for x in T])
print('账本实际滞后序列', lag.tolist())
pre = np.array([x['lag'] for x in T if x['date'] <= '2026-12-10'])
post = np.array([x['lag'] for x in T if x['date'] > '2026-12-10'])


def seq(src, blk=5):
    o = np.empty(n, int)
    i = rng.integers(len(src))
    for t in range(n):
        if rng.random() < 1 / blk:
            i = rng.integers(len(src))
        o[t] = src[i]
        i = (i + 1) % len(src)
    return o


for nm, src in (('12-10 以前的滞后（平均%.1f天）' % pre.mean(), pre), ('全部滞后（平均%.1f天）' % lag.mean(), lag)):
    X = []
    for _ in range(400):
        l = seq(src)
        t = np.arange(n)
        i = np.maximum.accumulate(np.maximum(t - (l - 1), 0))
        X.append(f(ix_run(i)))
    rep('按账本真实滞后：' + nm, X)
json.dump(O, open(W + '/e2.json', 'w'), ensure_ascii=False)
