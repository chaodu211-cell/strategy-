"""D3 数据挖掘校正。零假设下（信号与行情错开）同样在 N 组配置里挑夏普最高的一组。
null1：每组配置的整条目标路径平移；null2：只平移上游信号（价格类模块照常），策略照常重算。"""

import sys
from core import *
import pickle, multiprocessing as mp

A = None


def init():
    global A, D, E, Z0, L, C
    D = Data()
    E = Engine(D)
    a, z = D.start - 1, D.sig_end + 1
    Z0 = (a, z)
    L = z - a
    P = pickle.load(open(W + '/pool_tg.pkl', 'rb'))
    C = P


def roll(x, k):
    a, z = Z0
    y = x.copy()
    y[a:z] = np.roll(x[a:z], k)
    return y


def w1(a):
    seed, n, ids = a
    rng = np.random.default_rng([20261222, 31, seed])
    o = []
    for _ in range(n):
        s = int(rng.integers(63, L - 63))
        b = []
        for i in ids:
            c = C[i]
            x = roll(c['exp'].astype(float), s)
            m = E.run(c['p'], tg=(x, None, roll(c['src'], s), roll(c['sel'].astype(np.int64), s), None, None))
            b.append(m['sharpe'])
        o.append(b)
    return 1, np.array(o, np.float32)


def w2(a):
    seed, n, ids = a
    rng = np.random.default_rng([20261222, 32, seed])
    o = []
    un = lambda q: np.unpackbits(q)[: D.n].astype(bool)
    SS = {i: {k: un(v) for k, v in C[i]['S'].items()} | {'tdc': C[i]['tdc'].astype(float)} for i in ids}
    for _ in range(n):
        s = int(rng.integers(63, L - 63))
        b = []
        for i in ids:
            b.append(E.run(C[i]['p'], S={k: roll(v, s) for k, v in SS[i].items()})['sharpe'])
        o.append(b)
    return 2, np.array(o, np.float32)


def go(a):
    return w1(a[1:]) if a[0] == 1 else w2(a[1:])


if __name__ == '__main__':
    rng = np.random.default_rng(20261222)
    idsP = rng.choice(2000, 300, replace=False)
    idsM = 2000 + rng.choice(1000, 300, replace=False)
    ids = np.r_[idsP, idsM].tolist()
    J = [(1, s, 20, ids) for s in range(20)] + [(2, s, 15, ids) for s in range(20)]
    R = {1: [], 2: []}
    with mp.Pool(3, initializer=init) as p:
        for k, o in p.imap(go, J):
            R[k].append(o)
            print(k, len(R[k]), flush=True)
    O = {}
    for k, t in ((1, '整条目标路径错开'), (2, '只把上游信号错开')):
        X = np.vstack(R[k])
        mx = X.max(1)
        O[k] = dict(max=mx.tolist(), n=len(mx), N=X.shape[1])
        print(
            f"{t}：{len(mx)} 次平移 × {X.shape[1]} 组；每次的最高夏普 中位 {np.median(mx):.3f} 95% {np.quantile(mx,.95):.3f} 最高 {mx.max():.3f}；≥1.576 的比例 {(mx>=1.576).mean():.4f} → p≤{(1+(mx>=1.576).sum())/(1+len(mx)):.4f}；单组中位 {np.median(X):.3f}"
        )
    json.dump(O, open(W + '/d3.json', 'w'))
    print('done')
