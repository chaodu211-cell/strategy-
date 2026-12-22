"""D1b（方案外）best-weights 标定窗（2017-10-18 起）之前 / 之后，分别做平移安慰剂，并给「去掉该族」的对照。各窗内独立平移，只算该窗的夏普与 g。"""

import sys
from core import *
import multiprocessing as mp

D = Data()
E = Engine(D)
S0 = {k: v.copy() for k, v in D.S.items()}
S0['rzwin'] = D.rzwin.copy()
S0['tdc'] = D.tdc.copy()
S0['bbconf'] = D.bbconf.copy()
S0['bbfall'] = D.bbfall.copy()
c = D.idx['2017-10-17']
WIN = {'前': (D.start, c), '后': (c, D.n - 1)}
RG = {'前': (D.start - 1, c), '后': (c, D.sig_end + 1)}
G = {
    '实心红点': ['red'],
    '空心红点': ['red_ad'],
    '红点两档': ['red', 'red_ad'],
    '蓝点': ['blue'],
    '黄点': ['yellow', 'tdc'],
    'vix反转': ['tri'],
    'best-weights全部': ['red', 'red_ad', 'blue', 'yellow', 'tdc', 'tri'],
    'CCC三条+封顶': ['top', 'stress', 'above', 'bbconf', 'bbfall'],
    'GFSI': ['gfsi'],
    '盈利修正零点': ['rzwin'],
    '抄底三类': ['blue', 'tri', 'gfsi'],
}
OFF = {
    '实心红点': dict(on_red=0),
    '空心红点': dict(on_red_ad=0),
    '红点两档': dict(on_red=0, on_red_ad=0),
    '蓝点': dict(on_blue=0),
    '黄点': dict(on_yellow=0),
    'vix反转': dict(on_tri=0),
    'best-weights全部': dict(on_red=0, on_red_ad=0, on_blue=0, on_yellow=0, on_tri=0),
    'CCC三条+封顶': 'S',
    'GFSI': dict(on_gfsi=0),
    '盈利修正零点': dict(on_rz=0),
    '抄底三类': dict(on_blue=0, on_tri=0, on_gfsi=0),
}


def m2(w, **k):
    a, z = WIN[w]
    m = E.run(start=a, end=z, **k)
    return m['sharpe'], m['g'], m['mdd']


def work(a):
    g, w, seed, n = a
    rng = np.random.default_rng([20261222, 41, sum(map(ord, g)), w == '前', seed])
    x, z = RG[w]
    L = z - x
    o = []
    for _ in range(n):
        s = int(rng.integers(42, L - 42))
        S = dict(S0)
        for q in G[g]:
            y = S0[q].copy()
            y[x:z] = np.roll(S0[q][x:z], s)
            S[q] = y
        o.append(m2(w, S=S))
    return g, w, o


if __name__ == '__main__':
    R = {}
    J = [(g, w, s, 500) for g in G for w in WIN for s in range(3)]
    with mp.Pool(3) as p:
        for g, w, o in p.imap(work, J):
            R.setdefault((g, w), []).extend(o)
    B = {w: m2(w) for w in WIN}
    print('基准', {w: '夏普%.2f g%.2f 回撤%.0f%%' % (v[0], v[1], v[2] * 100) for w, v in B.items()})
    O = {}
    print('每格：基准−去掉（Δ夏普）｜基准−随机时点中位（Δ夏普），p(夏普) p(g)')
    for g in G:
        t = []
        for w in WIN:
            a = np.array(R[(g, w)])
            if OFF[g] == 'S':
                r = m2(w, S=dict(S0, top=np.zeros(D.n, bool), stress=np.zeros(D.n, bool), above=np.zeros(D.n, bool)))
            else:
                r = m2(w, p=OFF[g])
            p = (1 + (a[:, 0] >= B[w][0]).sum()) / (1 + len(a))
            q = (1 + (a[:, 1] >= B[w][1]).sum()) / (1 + len(a))
            O[f'{g}|{w}'] = dict(
                drop=[float(B[w][i] - r[i]) for i in range(3)],
                rand=float(B[w][0] - np.median(a[:, 0])),
                p=float(p),
                pg=float(q),
            )
            t.append(
                f"{w}：去掉{B[w][0]-r[0]:+.2f} 回撤{r[2]*100:.0f}% ｜随机{B[w][0]-np.median(a[:,0]):+.2f} p={p:.3f}/{q:.3f}"
            )
        print(f'{g:14s}', '   '.join(t))
    json.dump(O, open(W + '/d1b.json', 'w'), ensure_ascii=False)
