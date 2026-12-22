"""D1 循环平移安慰剂（整条目标路径；逐族信号），D2 随机日期安慰剂。统计量：夏普、g、回撤。"""

import sys
from upstream import *
import multiprocessing as mp

D = Data()
E = Engine(D)
S0 = {k: v.copy() for k, v in D.S.items()}
S0['rzwin'] = D.rzwin.copy()
S0['tdc'] = D.tdc.copy()
S0['bbconf'] = D.bbconf.copy()
S0['bbfall'] = D.bbfall.copy()
A, Z = D.start - 1, D.sig_end + 1
L = Z - A
F = dict(
    red='实心红点',
    red_ad='空心红点',
    blue='蓝点',
    yellow='黄点',
    top='CCC见顶',
    stress='CCC压力',
    above='CCC高于线',
    tri='vix反转',
    gfsi='GFSI',
    rzwin='盈利修正',
)
G = dict(
    红点两档=['red', 'red_ad'],
    CCC三条=['top', 'stress', 'above', 'bbconf', 'bbfall'],
    抄底三类=['blue', 'tri', 'gfsi'],
    best_weights全部=['red', 'red_ad', 'blue', 'yellow', 'tdc', 'tri'],
    上游全部=list(F) + ['tdc', 'bbconf', 'bbfall'],
)


def roll(x, k):
    y = x.copy()
    y[A:Z] = np.roll(x[A:Z], k)
    return y


rz_ev = np.array([np.searchsorted(D.dates, np.datetime64(e), 'right') for e in D.raw['rzEvents']])
rz_ev = rz_ev[(rz_ev >= A) & (rz_ev < Z)]


def eps(k):
    if k == 'rzwin':
        return [np.arange(i, min(i + 63, D.n)) for i in rz_ev]
    ix = np.flatnonzero(S0[k])
    ix = ix[(ix >= A) & (ix < Z)]
    return np.split(ix, np.flatnonzero(np.diff(ix) > 5) + 1)


def rnd(k, rng):
    z = np.zeros(D.n, bool)
    for e in eps(k):
        i = rng.integers(A, Z - (e[-1] - e[0]))
        z[e - e[0] + i] = True
    return z


base_tg = E.targets(dict(BASE), S0)


def work(a):
    kind, k, seed, n = a
    rng = np.random.default_rng([20261222, sum(map(ord, kind + k)), seed])
    out = []
    for _ in range(n):
        s = int(rng.integers(63, L - 63))
        if kind == 'path':
            m = E.run(tg=tuple(roll(x, s) for x in base_tg))
        elif kind == 'shift':
            S = dict(S0)
            [S.__setitem__(q, roll(S0[q], s)) for q in G.get(k, [k])]
            m = E.run(S=S)
        else:
            S = dict(S0)
            [S.__setitem__(q, rnd(q, rng)) for q in G.get(k, [k]) if q in F]
            m = E.run(S=S)
        out.append((float(m['sharpe']), float(m['g']), float(m['mdd'])))
    return kind, k, out


if __name__ == '__main__':
    b = E.run(S=S0)
    J = (
        [('path', '-', s, 1250) for s in range(4)]
        + [('shift', k, s, 500) for k in list(F) + list(G) for s in range(4)]
        + [('rand', k, s, 500) for k in list(F) + [g for g in G if g != 'CCC三条'] for s in range(4)]
    )
    R = {}
    with mp.Pool(4) as p:
        for kind, k, o in p.imap(work, J, chunksize=1):
            R.setdefault((kind, k), []).extend(o)
    pv = lambda a, j, x: (1 + (a[:, j] >= x).sum()) / (1 + len(a))
    O = {}
    a = np.array(R[('path', '-')])
    print(
        f"整条路径平移 n={len(a)}：夏普中位 {np.median(a[:,0]):.3f} 95% {np.quantile(a[:,0],.95):.3f} 99% {np.quantile(a[:,0],.99):.3f} 最高 {a[:,0].max():.3f}；p(夏普)={pv(a,0,b['sharpe']):.4f} p(g)={pv(a,1,b['g']):.4f} p(回撤)={pv(a,2,b['mdd']):.4f}"
    )
    for kind, t in (('shift', '循环平移（保留信号自身的疏密）'), ('rand', '随机日期（同次数、同长度）')):
        print('===', t, '：安慰剂夏普中位/95% ｜ 基准 − 中位 ｜ p(夏普) p(g) p(回撤)')
        for (kd, k), v in R.items():
            if kd != kind:
                continue
            a = np.array(v)
            O[f'{kd}|{k}'] = dict(
                med=float(np.median(a[:, 0])),
                q95=float(np.quantile(a[:, 0], 0.95)),
                p=[float(pv(a, 0, b['sharpe'])), float(pv(a, 1, b['g'])), float(pv(a, 2, b['mdd']))],
                mddmed=float(np.median(a[:, 2])),
                n=len(a),
                d=np.round(a[:, 0], 4).tolist(),
            )
        for k in list(F) + list(G):
            q = O.get(f'{kind}|{k}')
            if q:
                print(
                    f"{F.get(k,k):16s} {q['med']:.3f}/{q['q95']:.3f} | {b['sharpe']-q['med']:+.3f} | {q['p'][0]:.4f} {q['p'][1]:.4f} {q['p'][2]:.4f} | 回撤中位 {q['mddmed']*100:.0f}%"
                )
    a = np.array(R[('path', '-')])
    O['path'] = dict(
        d=np.round(a[:, 0], 4).tolist(),
        g=np.round(a[:, 1], 4).tolist(),
        p=[float(pv(a, 0, b['sharpe'])), float(pv(a, 1, b['g'])), float(pv(a, 2, b['mdd']))],
    )
    json.dump(O, open(W + '/d12.json', 'w'), ensure_ascii=False)
