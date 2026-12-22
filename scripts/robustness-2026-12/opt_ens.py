"""参数集成：以每组随机参数为中心，再各挪 ±1 格抽 16 份，目标仓位取平均。150 组中心 × 五种情形。"""

import sys, time
import multiprocessing as mp
from opt_single import *
from c2_joint import GR, INT

K = 16


def at(x):
    """格子坐标（每个参数 −2~2）→ 参数；与 c2_joint.draw 的取值规则相同"""
    p, u = {}, {}
    for g, v in zip(GR, x):
        gr = [g['base'] if z is None else z for z in g['grid']]
        v = float(np.interp(v, [-2, -1, 0, 1, 2], gr))
        if g['name'] in INT:
            v = int(round(v))
        (p if g['name'] in BASE else u)[g['name']] = v
    if 'bond_off' in p:
        p['bond_off'] = min(p['bond_off'], p['bond_on'])
    if 'tdc_rearm' in u:
        u['tdc_rearm'] = min(u['tdc_rearm'], u['tdc_th'] - 1)
    return p, u


LAYER = np.array([g['layer'] == 'strategy' for g in GR])


def members(rng, x, k=K, only_strategy=False):
    """中心 x 周围的 k 份参数"""
    o = []
    for _ in range(k):
        d = rng.uniform(-1, 1, len(GR))
        o.append(at(np.clip(x + (d * LAYER if only_strategy else d), -2, 2)))
    return o


def run_mix(g, W, mixes, band, friction=True, sizes=(), bands=None, scales=None):
    """mixes: 名字 → [(p, u, 份额)]；行依次为：各改法、现行的减仓刻度 FS、sizes 里每个（名字, 刻度）、QQQ。
    bands、scales: 名字 → 再平衡带、目标仓位的倍数，不写就是 1"""
    D, U = g['D'], g['U']
    S = {}

    def sig(p, u):
        k = (tuple(sorted(u.items())), p.get('rz_days', 63))
        if k not in S:
            S[k] = U.signals(u, k[1])
        return S[k]

    kw = {}
    if friction:
        kw.update(delay=1, cost_mult=2.0, rate=g['rate'])
    rb = np.nan_to_num(D.rb[D.start + 1 :])
    out = np.zeros((len(mixes) + len(FS) + len(sizes) + 1, 5, 3 + 2 * REP), np.float32)
    want = {}
    for i, (n, f) in enumerate(sizes):
        want.setdefault(n, []).append((len(mixes) + len(FS) + i, f))
    for wi, w in enumerate(WORLDS):
        M = Mix(g['W'].get(W.asset) if w == 'F2' else g['E'])
        out[-1, wi] = summary(np.nan_to_num(D.rq[D.start + 1 :]), W, g['y'])
        for vi, (name, sl) in enumerate(mixes.items()):
            nav = M.run([(p, W.signals(w, sig(p, u)), x) for p, u, x in sl], 1, band=band * (bands or {}).get(name, 1), scale=(scales or {}).get(name, 1.0), **kw)[0]
            r = nav[1:] / nav[:-1] - 1
            out[vi, wi] = summary(r, W, g['y'])
            for row, f in [(len(mixes) + i, f) for i, f in enumerate(FS)] * (vi == 0) + want.get(name, []):
                out[row, wi] = summary(f * r + (1 - f) * rb, W, g['y'])
    return out


VE = ['base', 'c2', 'c2-', 'c3', 'c3-']


def work(a):
    k, n = a
    g = setup()
    rng = np.random.default_rng([20261222, 92, k])
    o = []
    for i in range(n):
        x = rng.uniform(-1, 1, len(GR))
        p, u = at(x)
        a2, a3 = members(rng, x), members(rng, x, only_strategy=True)
        eq = lambda m: [(q, v, 1 / len(m)) for q, v in m]
        mixes = {'base': [(p, u, 1.0)], 'c2': eq(a2), 'c2-': eq(a2[:8]), 'c3': eq(a3), 'c3-': eq(a3[:8])}
        o.append(run_mix(g, World(rng, g['D']), mixes, p['band']))
        tidy(g)
    return np.array(o)


if __name__ == '__main__':
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 150
    t = time.time()
    with mp.Pool(4) as P:
        X = np.concatenate(P.map(work, [(k, 5) for k in range(n // 5)], chunksize=1))
    np.save(W + '/opt_ens.npy', X)
    print(X.shape, '%.0f 秒' % (time.time() - t))
    from opt_judge import table

    R = table(X, VE, None, {})
    for k in VE[1:]:
        o = R[k]
        dt = ' '.join(f'{(x-y)*100:+5.1f}' for x, y in zip(o['tail'], o['tail0']))
        print(
            f"{k:4s} 破−50% {o['q0']:.1%} → {o['q']:.1%}（减仓到 {o['cut']:.2f}） | 年化 {o['g']:.1%} / 同样风险的减仓 {o['same']:.1%} / 差 {o['edge']*100:+.1f}"
            f" | {dt} | 历史回撤中位 {o['mdd'][0]:.1%} 夏普中位 {o['sharpe'][0]:.2f} | 1{'✓' if o['c1'] else '✗'} 2{'✓' if o['c2'] else '✗'} 3{'✓' if o['c3'] else '✗'}"
        )
    print('现行', R['base']['tail'], R['base']['med'], R['base']['mdd'], R['base']['sharpe'])
    json.dump(R, open(W + '/opt_ens.json', 'w'))
