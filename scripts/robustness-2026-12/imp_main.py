"""正式对照（improve-plan.md）：闲钱的几种放法、去掉空心红点，各配五档系数，和「16 套平均直接缩仓」比。
python3 imp_main.py 202        正式对照
python3 imp_main.py 203        换种子复核（只留四条主候选，不含相邻取值和 r1）
0.95 那一档是看过结果后补的，只用来画「风险—年化」的取舍，不参与判定。"""

import sys, time
import multiprocessing as mp
from imp import *
from imp_scan import member_targets, two

G2 = lambda a, b, **k: {'GLD': a, 'IEF': b, **k}
BASKET = {
    's1': (G2(0.5, 0.5), '静态'), 's2': (G2(0.5, 0.5), 'MA200'), 's3': ({'UGL': 0.5, 'TYD': 0.5}, 'MA200'), 's4': (G2(1 / 3, 1 / 3, MF=1 / 3), '静态'),
    's1 金⅓债⅔': (G2(1 / 3, 2 / 3), '静态'), 's1 金⅔债⅓': (G2(2 / 3, 1 / 3), '静态'), 's1 换 TLT': ({'GLD': 0.5, 'TLT': 0.5}, '静态'), 's1 加 UUP': (G2(1 / 3, 1 / 3, UUP=1 / 3), '静态'),
    's2 150 日': (G2(0.5, 0.5), 'MA150'), 's2 250 日': (G2(0.5, 0.5), 'MA250'), 's2 12 个月': (G2(0.5, 0.5), 'MOM252'),
    's3 1.5 倍': ({'UGL': 0.375, 'TYD': 0.375}, 'MA200'),
    's4 期货⅕': (G2(0.4, 0.4, MF=0.2), '静态'), 's4 期货½': (G2(0.25, 0.25, MF=0.5), '静态'),
}  # fmt: skip
MAIN = ['s1', 's2', 's4', 's3']
LITE = sys.argv[1:2] == ['203']
SL = [('BIL', 1.0)] + [(n, k) for n in MAIN for k in (0.5, 1.0, 0.0)] + ([] if LITE else [(n, 0.5) for n in BASKET if n not in MAIN])
CORE = ['P'] if LITE else ['P', 'r1']  # 16 套平均；去掉空心红点的 16 套平均
F5 = [1.0, 0.95, 0.9, 0.85, 0.8, 0.75]
ROWS = [(c, f, s, k) for c in CORE for f in F5 for s, k in SL]
RI = {r: i for i, r in enumerate(ROWS)}
XTRA = [('Exeter', 1.0), ('Exeter', 0.75), ('QQQ', 1.0)]
NR3 = len(ROWS) + len(GA) + len(XTRA)
_b = {}


def work(a):
    k, n, tag, h = a
    g = setup()
    D, U = g['D'], g['U']
    if not _b:
        _b.update({(s, z): None if s == 'BIL' else sleeve(D, *BASKET[s], z) for s, z in SL})
    rng = np.random.default_rng([20261222, tag, k])
    out = []
    for _ in range(n):
        x = rng.uniform(-1, 1, len(GR))
        p, u0 = at(x)
        W = World2(rng, D, h)
        rz = p.get('rz_days', 63)
        S = [U.signals(u, rz) for u in strata(rng, x)]
        S0 = U.signals(u0, rz)
        bd = p.get('band', 0.25)
        o = np.zeros((NR3, 5, 3 + 4 * RP), np.float32)
        for wi, w in enumerate(WORLDS):
            E = g['W'].get(W.asset) if w == 'F2' else g['E']
            d = E.D
            ret, cost, rb = np.nan_to_num(d.ret), np.nan_to_num(d.cost, nan=0.002), np.nan_to_num(d.rb[d.start + 1 :])
            go = lambda X, ent, b: nav3(ret, cost, d.days, d.tool, d.lev, d.b, X, ent, d.start, d.n - 1, d.sig_end, b, 2.0, g['rate'], 1)
            sg = [W.signals(w, z) for z in S]
            for c in CORE:
                M, sel, ent = member_targets(E, p, dict(on_red_ad=0) if c == 'r1' else {}, sg)
                X = two(M.mean(0), sel)
                for f in F5:
                    v, cash, _ = go(X * f, ent, 0.1 * bd / 0.25)
                    for s, z in SL:
                        r = overlay(v, cash, _b[s, z], d)
                        o[RI[c, f, s, z], wi] = outcome(r, W, g['y'])
                        if (c, f, s) == ('P', 1.0, 'BIL'):
                            for gi, q in enumerate(GA):
                                o[len(ROWS) + gi, wi] = outcome(q * r + (1 - q) * rb, W, g['y'])
            M, sel, ent = member_targets(E, p, {}, [W.signals(w, S0)])
            for j, (nm, f) in enumerate(XTRA):
                if nm == 'QQQ':
                    r = np.nan_to_num(g['D'].rq[d.start + 1 :])
                else:
                    v = go(two(M[0], sel) * f, ent, bd * f)[0]
                    r = v[1:] / v[:-1] - 1
                o[len(ROWS) + len(GA) + j, wi] = outcome(r, W, g['y'])
        out.append(o)
        tidy(g)
    return np.array(out)


def gen(tag, n, h=H, name=None):
    t = time.time()
    with mp.Pool(4) as P:
        X = np.concatenate(P.map(work, [(k, 5, tag, h) for k in range(n // 5)], chunksize=1))
    np.save(f'{W}/{name or "imp_main"}_{tag}.npy', X)
    print(X.shape, '%.0f 秒' % (time.time() - t), flush=True)


if __name__ == '__main__':
    gen(int(sys.argv[1]), int(sys.argv[2]) if len(sys.argv) > 2 else 360)
