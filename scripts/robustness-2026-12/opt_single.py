"""单项候选：600 组随机参数 × 五种情形，与直接减仓比。"""

import sys, time
import multiprocessing as mp
from opt import *

NAMES = {
    'a1': '抄底最多 3 倍', 'a2': '抄底仓位随时封顶', 'a3': '全部多头随时封顶', 'a4': '回撤闸', 'b1': '红点减半',
    'b2': '去掉空心红点', 'b3': '轮动减半', 'b4': 'CCC 压力线取平均', 'b5': 'CCC 均线取平均', 'c1': '分两天成交',
}  # fmt: skip
TARGET = dict(a1=[4], b1=[1], b2=[1], b3=[2])  # 其余用 F1–F4 平均


def lim(p, x):
    return {k: min(p.get(k, BASE[k]), x) for k in ('tri_value', 'gfsi_value', 'blue_value')}


def variants(p, u):
    """名字 → (份额列表 [(改参数, 改上游, 份额)], 平滑天数)"""
    b = p.get('cap_budget', 0.5)
    c, m = u.get('ccc_pct', 95), u.get('ccc_mascale', 1.0)
    lines = lambda o: [({}, dict(ccc_pct=min(c + x, 99.6)), 1 / len(o)) for x in o]
    mas = lambda o: [({}, dict(ccc_mascale=m * x), 1 / len(o)) for x in o]
    red = lambda w: [({}, {}, w), (dict(on_red=0, on_red_ad=0), {}, 1 - w)]
    rot = lambda w: [({}, {}, w), (dict(on_mom=0), {}, 1 - w)]
    s = lambda **k: [(k, {}, 1.0)]
    V = {'base': (s(), 1)}
    for k, x in (('a1', 3), ('a1-', 2.5), ('a1+', 3.5)):
        V[k] = (s(**lim(p, x)), 1)
    for a, mode in (('a2', 1), ('a3', 2)):
        for k, x in (('', 1), ('-', 0.8), ('+', 1.2)):
            V[a + k] = (s(cap_mode=mode, cap_budget=b * x), 1)
    for k, x in (('a4', 0.2), ('a4-', 0.15), ('a4+', 0.25)):
        V[k] = (s(dd_gate=1, dd_trig=x), 1)
    for k, x in (('', 0.5), ('-', 0.25), ('+', 0.75)):
        V['b1' + k] = (red(x), 1)
        V['b3' + k] = (rot(x), 1)
    V['b2'] = (s(on_red_ad=0), 1)
    V['b4'], V['b4-'], V['b4+'] = (lines((-5, -2, 0, 2, 4)), 1), (lines((-2, 0, 2)), 1), (lines((-10, -5, 0, 2.5, 4.5)), 1)
    V['b5'], V['b5-'], V['b5+'] = (mas((0.8, 1, 1.2)), 1), (mas((0.9, 1, 1.1)), 1), (mas((0.6, 1, 1.4)), 1)
    V['c1'], V['c1+'] = (s(), 2), (s(), 3)
    return V


KEYS = list(variants({}, {}))
_g = {}


def setup():
    if not _g:
        D = Data()
        _g.update(D=D, E=Engine(D), U=Up(D), W=Swap(D), rate=dff_rate(D), y=years(D))
    return _g


def sample(g, p, u, W, V, worlds=range(5), friction=True, cuts=True):
    """一组参数 → [改法 + 减仓刻度, 情形, 指标]"""
    D, U = g['D'], g['U']
    S = {}

    def sig(du):
        k = tuple(sorted(du.items()))
        if k not in S:
            S[k] = U.signals(dict(u, **du), p.get('rz_days', 63))
        return S[k]

    kw = dict(band=p.get('band', 0.25))
    if friction:
        kw.update(delay=1, cost_mult=2.0, rate=g['rate'])
    out = np.zeros((len(V) + (len(FS) if cuts else 0), len(worlds), 3 + 2 * REP), np.float32)
    rb = np.nan_to_num(D.rb[D.start + 1 :])
    for wi, w in enumerate(worlds):
        w = WORLDS[w]
        M = Mix(g['W'].get(W.asset) if w == 'F2' else g['E'])
        for vi, (sl, sm) in enumerate(V.values()):
            nav = M.run([(dict(p, **dp), W.signals(w, sig(du)), x) for dp, du, x in sl], sm, **kw)[0]
            r = nav[1:] / nav[:-1] - 1
            out[vi, wi] = summary(r, W, g['y'])
            if vi == 0 and cuts:
                for fi, f in enumerate(FS):
                    out[len(V) + fi, wi] = summary(f * r + (1 - f) * rb, W, g['y'])
    return out


def tidy(g):
    for E in [g['E']] + list(g['W'].c.values()):
        E._c.clear()
    U = g['U']
    U.c.clear()
    U.bw.c.clear()
    U.cr.pc = {k: v for k, v in U.cr.pc.items() if k == 252}


def work(a):
    k, n = a
    g = setup()
    rng = np.random.default_rng([20261222, 91, k])
    o = []
    for _ in range(n):
        p, u = draw(rng, 'both', 1)
        o.append(sample(g, p, u, World(rng, g['D']), variants(p, u)))
    tidy(g)
    return np.array(o)


if __name__ == '__main__':
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 600
    t = time.time()
    with mp.Pool(4) as P:
        X = np.concatenate(P.map(work, [(k, 15) for k in range(n // 15)], chunksize=1))
    np.save(W + '/opt_single.npy', X)
    print(X.shape, '%.0f 秒' % (time.time() - t))
