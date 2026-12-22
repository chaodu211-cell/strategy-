"""方案外：再平衡带。取平均以后目标一次只动一小步，25 个点的带子会让实际仓位长期偏离；比较几种宽度。"""

import sys, time
import multiprocessing as mp
from opt_rec import *

BF = {'base75': (1, 0.75, 0.4), 'P75': (1, 0.75, 0.4, 0.2), 'P': (1, 0.4)}
NB = ['base'] + [f'{n}|{f}' for n, v in BF.items() for f in v]


def work(a):
    k, n = a
    g = setup()
    rng = np.random.default_rng([20261222, 106, k])
    o = []
    for i in range(n):
        x = rng.uniform(-1, 1, len(GR))
        c, ms = at(x), strata(rng, x)
        o.append(run_mix(g, World(rng, g['D']), {m: rec(m.split('|')[0], c, ms, None) for m in NB}, c[0]['band'],
                         bands={m: float(m.split('|')[1]) for m in NB if '|' in m}, scales={m: 0.75 for m in NB if '75' in m}))  # fmt: skip
        tidy(g)
    return np.array(o)


if __name__ == '__main__':
    t = time.time()
    with mp.Pool(4) as P:
        X = np.concatenate(P.map(work, [(k, 5) for k in range(40)], chunksize=1))
    np.save(W + '/opt_band.npy', X)
    A = [1, 2, 3, 4]
    c = np.array([score(X, len(NB) + i, A) for i in range(len(FS))]).T
    for i, m in enumerate(NB):
        q, y = score(X, i, A)
        print(f"{m:10s} 破−50% {q:.1%} 年化 {y:.1%} 比同样风险的减仓 {(y - np.interp(q, np.maximum.accumulate(c[0]), c[1]))*100:+.1f} | 历史回撤中位 " + ' '.join(f'{np.median(X[:, i, w, 1])*100:.1f}' for w in range(5)))
    print(X.shape, '%.0f 秒' % (time.time() - t))
