"""方案外：GFSI 换成「纳指 20 天跌 8% 以上 + 长期趋势没坏」，在同一批随机参数里配对比较（两层各 ±1 格）。"""

import multiprocessing as mp, numpy as np, pandas as pd
from collections import Counter
import ups_credit as C
from c2_joint import draw

NAMES = ['GFSI 原版', '只看跌幅+趋势', '只看跌幅，不看趋势', '完全不用 GFSI']


def setup():
    from upstream import Data, Engine, Up

    D = Data()
    U = Up(D)
    return D, Engine(D), U, pd.Series(100.0, U.gf.idx)


def one(D, E, U, full, p, u, S):
    """四种写法各跑一次：年化、回撤、夏普、回撤谷底年份"""
    G = U.gf
    z = np.zeros(D.n, bool)
    o = []
    for g in (G.to_panel(D, u), G.to_panel(D, u, pct=full), G.to_panel(D, dict(u, gf_filter=0), pct=full), z):
        m = E.run(p, S=dict(S, gfsi=g), full=True)
        v = m['nav']
        j = int((v / np.maximum.accumulate(v) - 1).argmin())
        o.append([m['cagr'], m['mdd'], m['sharpe'], int(str(D.dates[D.start - 1 + j])[:4])])
    return o


def work(k):
    D, E, U, full = setup()
    rng = np.random.default_rng([20261222, 77, k])
    o = []
    for _ in range(250):
        p, u = draw(rng, 'both', 1)
        o.append(one(D, E, U, full, p, dict(C.U0, **u), U.signals(u, p.get('rz_days', 63))))
    return o


if __name__ == '__main__':
    D, E, U, full = setup()
    for n, x in zip(NAMES, one(D, E, U, full, {}, dict(C.U0), U.signals())):
        print(f'现行参数 {n:12s} 年化 {x[0]:.1%} 回撤 {x[1]:.1%} 夏普 {x[2]:.3f}')
    with mp.Pool(4) as P:
        X = np.array(sum(P.map(work, range(8), chunksize=1), []))
    print(f'随机参数 {len(X)} 组')
    for j, n in enumerate(NAMES):
        x = X[:, j]
        bad = x[:, 1] < -0.5
        print(
            f'  {n:12s} 中位 年化 {np.median(x[:,0]):.1%} 回撤 {np.median(x[:,1]):.1%} 夏普 {np.median(x[:,2]):.3f}；'
            f'回撤最差 5% {np.quantile(x[:,1],.05):.1%}；破 −50% {bad.mean():.1%}，谷底年份 {Counter(x[bad,3].astype(int).tolist()).most_common(4)}'
        )
    for j in (1, 2, 3):
        d = X[:, j, :3] - X[:, 0, :3]
        print(f'  {NAMES[j]} − 原版：中位差 {np.median(d,0).round(4)}，更好的比例 {(d>0).mean(0).round(2)}')
    # 只加一次多出来的信号，看哪一次加深回撤
    G = U.gf
    z0 = G.to_panel(D, C.U0)
    pi = pd.DatetimeIndex(D.dates)
    S = U.signals()
    b = E.run(S=dict(S, gfsi=z0), full=True)
    for d in ('2010-02-08', '2010-05-19', '2012-06-01', '2012-11-15', '2018-04-09', '2018-10-11', '2025-03-06'):
        z = z0.copy()
        z[pi.searchsorted(pd.Timestamp(d))] = True
        m = E.run(S=dict(S, gfsi=z), full=True)
        print(f"  原版再加 {d}：终值 ×{m['nav'][-1]/b['nav'][-1]:.3f}，回撤 {m['mdd']:.1%}")
