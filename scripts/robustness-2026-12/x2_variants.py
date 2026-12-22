"""方案外：候选简化放到同一批随机参数里配对比较（两层各 ±1 格）；折扣叠加。"""

from paths import ROB
import sys
import multiprocessing as mp, numpy as np, json
from c2_joint import draw

V = {
    '去掉空心红点': dict(on_red_ad=0),
    '去掉实心红点': dict(on_red=0),
    '两档红点都去掉': dict(on_red=0, on_red_ad=0),
    '不融资（≤3倍）': dict(max_weight=1.0),
    '三角和GFSI改3倍': dict(tri_value=3.0, gfsi_value=3.0),
    '去掉CCC见顶': dict(on_top=0),
    '去掉黄点': dict(on_yellow=0),
    '去掉蓝点': dict(on_blue=0),
    '去掉压力封顶': dict(on_cap=0, on_gfsi_above=0),
    '去掉BB解除': dict(on_release=0),
    '去掉零点': dict(on_rz=0),
    '去掉GFSI': dict(on_gfsi=0),
    '去掉三角': dict(on_tri=0),
    '只做QQQ': dict(on_mom=0),
    '去空心红+不融资': dict(on_red_ad=0, max_weight=1.0),
}


def work(a):
    k, n = a
    from upstream import Data, Engine, Up
    import pandas as pd
    from core import W

    D = Data()
    E = Engine(D)
    U = Up(D)
    rng = np.random.default_rng([20261222, 61, k])
    c = D.idx['2017-10-17'] - D.start
    o = []
    H = []
    y = pd.to_numeric(
        pd.read_csv(ROB + '/dl/fred/DFF.csv', index_col=0, parse_dates=True).iloc[:, 0], errors='coerce'
    ).dropna()
    i = pd.DatetimeIndex(D.dates)
    rate = y.reindex(i.union(y.index)).ffill().reindex(i).values / 100 + 0.025
    sh = lambda x: x.mean() / x.std(ddof=1) * 252**0.5
    A, Z = D.start - 1, D.sig_end + 1

    def q(m):
        r = m['nav'][1:] / m['nav'][:-1] - 1
        return [float(m['sharpe']), float(m['mdd']), float(m['g']), float(sh(r[:c])), float(sh(r[c:]))], r

    for _ in range(n):
        p, u = draw(rng, 'both', 1)
        S = U.signals(u, p.get('rz_days', 63))
        row = [q(E.run(p, S=S, full=True))[0]]
        for v in V.values():
            row.append(q(E.run(dict(p, **v), S=S, full=True))[0])
        o.append(row)
        s = int(rng.integers(63, Z - A - 63))
        S2 = dict(S)
        for z in ('red', 'red_ad'):
            x = S[z].copy()
            x[A:Z] = np.roll(S[z][A:Z], s)
            S2[z] = x
        t = []
        for nm, pp, SS, kw in (
            ('参数随机', p, S, {}),
            ('+晚一天、成本×2、融资DFF+2.5%', dict(p, delay=1, cost_mult=2.0), S, dict(rate=rate)),
            ('+红点时点随机', dict(p, delay=1, cost_mult=2.0), S2, dict(rate=rate)),
            ('+不融资', dict(p, delay=1, cost_mult=2.0, max_weight=1.0), S2, {}),
        ):
            m, r = q(E.run(pp, S=SS, full=True, **kw))
            t.append((m, r.astype(np.float32)))
        H.append(t)
        if _ % 50 == 0:
            E._c.clear()
            U.c.clear()
            U.bw.c.clear()
            U.cr.pc = {k: v for k, v in U.cr.pc.items() if k == 252}
    return o, H


if __name__ == '__main__':
    with mp.Pool(int(sys.argv[1]) if len(sys.argv) > 1 else 4) as P:
        R = P.map(work, [(k, 40) for k in range(20)], chunksize=1)
    X = np.array([r for a, _ in R for r in a])
    print(X.shape, '基准参数随机：夏普中位 %.3f' % np.median(X[:, 0, 0]))
    O = {}
    print(
        '方案                Δ夏普中位  变好比例 | Δg中位  变好 | 回撤中位变化  变好 | 2017-10前 Δ夏普/变好 | 之后 Δ夏普/变好'
    )
    for j, n in enumerate(V, 1):
        d = X[:, j] - X[:, 0]
        md = np.median(d, 0)
        f = (d > 0).mean(0)
        O[n] = dict(d=md.tolist(), f=f.tolist())
        print(
            f"{n:14s} {md[0]:+.3f} {f[0]:4.0%} | {md[2]:+.3f} {f[2]:4.0%} | {md[1]*100:+5.1f}pp {f[1]:4.0%} | {md[3]:+.3f} {f[3]:4.0%} | {md[4]:+.3f} {f[4]:4.0%}"
        )
    print('=== 折扣叠加（全区间）')
    names = ['参数随机', '+晚一天、成本×2、融资DFF+2.5%', '+红点时点随机', '+不融资']
    sv = {}
    for j, n in enumerate(names):
        a = np.array([h[j][0] for _, H in R for h in H])
        O['叠加|' + n] = (
            [float(np.quantile(a[:, 0], z)) for z in (0.05, 0.5, 0.95)]
            + [float(np.quantile(a[:, 1], z)) for z in (0.05, 0.5)]
            + [float(np.expm1(np.median(a[:, 2])))]
        )
        print(
            f"{n:26s} 夏普 5/50/95% {np.quantile(a[:,0],.05):.2f}/{np.median(a[:,0]):.2f}/{np.quantile(a[:,0],.95):.2f} 年化中位 {np.expm1(np.median(a[:,2]))*100:.0f}% 回撤中位 {np.median(a[:,1])*100:.0f}% 最差5% {np.quantile(a[:,1],.05)*100:.0f}%"
        )
        sv[str(j)] = np.stack([h[j][1] for _, H in R for h in H])
    from core import W

    json.dump(O, open(W + '/x2.json', 'w'), ensure_ascii=False)
    np.savez(W + '/haircut_ret.npz', **sv)
