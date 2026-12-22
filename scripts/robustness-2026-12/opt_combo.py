"""组合复核：通过的三条（抄底最多 3 倍、轮动减半、全参数集成）合在一起，新种子；逐个拿掉；仓位刻度。"""

import sys, time
import multiprocessing as mp
from opt_ens import *
from opt_judge import table

NM = {
    'base': '现行', 'a1': '抄底 3 倍', 'b3': '轮动减半', 'c2': '全参数集成', 'a1+b3': '抄底 3 倍 + 轮动减半',
    'a1+c2': '抄底 3 倍 + 集成', 'b3+c2': '轮动减半 + 集成', 'a1+b3+c2': '三条一起',
}  # fmt: skip
SIZES = [(n, f) for n in ('a1+b3', 'a1+b3+c2') for f in (0.8, 0.6, 0.5)]


def build(name, centre, ms):
    ms = ms if 'c2' in name else [centre]
    o = []
    for p, u in ms:
        q = dict(p, **lim(p, 3)) if 'a1' in name else p
        o += [(q, u, 0.5), (dict(q, on_mom=0), u, 0.5)] if 'b3' in name else [(q, u, 1.0)]
    return [(p, u, w / len(ms)) for p, u, w in o]


def work(a):
    k, n = a
    g = setup()
    rng = np.random.default_rng([20261222, 93, k])
    o = []
    for i in range(n):
        x = rng.uniform(-1, 1, len(GR))
        c, ms = at(x), members(rng, x)
        o.append(run_mix(g, World(rng, g['D']), {m: build(m, c, ms) for m in NM}, c[0]['band'], sizes=SIZES))
        tidy(g)
    return np.array(o)


if __name__ == '__main__':
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 200
    t = time.time()
    with mp.Pool(4) as P:
        X = np.concatenate(P.map(work, [(k, 5) for k in range(n // 5)], chunksize=1))
    np.save(W + '/opt_combo.npy', X)
    print(X.shape, '%.0f 秒' % (time.time() - t))
    V = list(NM)
    R = table(X, V, None, {})
    pc = lambda x: ' '.join(f'{a*100:5.1f}' for a in x)
    print(len(X), '组中心；目标情形一律用 F1–F4 平均')
    for k in V:
        o = R[k]
        print(
            f"{NM[k]:16s} 破−50% {o['q']:.1%}（各情形 {pc(o['tail'])}） 五年年化中位 {o['g']:.1%}（{pc(o['med'])}） 比同样风险的减仓 {o['edge']*100:+.1f}"
            f" | 历史回撤中位 {pc(o['mdd'])} 夏普中位 {' '.join(f'{x:.2f}' for x in o['sharpe'])} | {'✓' if o['c1'] else '✗'}{'✓' if o['c2'] else '✗'}{'✓' if o['c3'] else '✗'}"
        )
    print('=== 仓位刻度')
    n0 = len(V) + len(FS)
    q = lambda v, w, j, z: float(np.quantile(X[:, v, w][:, j::2], z))
    S = {}
    rows = [('现行', 1.0, 0)] + [(NM[n], 1.0, V.index(n)) for n in ('a1+b3', 'a1+b3+c2')]
    rows += [(NM[n], f, n0 + i) for i, (n, f) in enumerate(SIZES)] + [('QQQ', 1.0, X.shape[1] - 1)]
    for n, f, v in rows:
        t = [tail(X, v, w) for w in range(5)]
        m = [med(X, v, w) for w in range(5)]
        lo = [q(v, w, 3, 0.05) for w in range(5)]
        d = [q(v, w, 4, 0.5) for w in range(5)]
        d5 = [q(v, w, 4, 0.05) for w in range(5)]
        S[f'{n}|{f}'] = dict(tail=t, med=m, lo=lo, dd=d, dd5=d5)
        half = lambda x: 0.5 * x[0] + 0.5 * float(np.mean(x[1:]))
        print(
            f'{n:14s} ×{f:.1f} 五年年化中位 N {m[0]:.0%} 失灵 {np.mean(m[1:]):.0%} | 最差5% N {lo[0]:.0%} 失灵 {np.mean(lo[1:]):.0%} | 五年内最大回撤中位 N {d[0]:.0%} 失灵 {np.mean(d[1:]):.0%}'
            f' | 破−50% N {t[0]:.1%} 失灵 {np.mean(t[1:]):.1%} 合计 {half(t):.1%}'
        )
    json.dump(dict(R=R, S=S), open(W + '/opt_combo.json', 'w'), ensure_ascii=False)
