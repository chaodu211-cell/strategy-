"""配置池：P = 两层参数 ±2 格的随机组合（与 C2 的 both_2 同一批种子）；M = 参数 ±1 格 + 16 个模块开关各以 1/2 概率打开。
存日收益、目标路径、上游信号，供 D3~D6 用。"""

from paths import ROB
import sys
import multiprocessing as mp, numpy as np, json, pickle
from c2_joint import draw

SW = [
    'on_red',
    'on_red_ad',
    'on_blue',
    'on_yellow',
    'on_top',
    'on_stress',
    'on_above',
    'on_tri',
    'on_gfsi',
    'on_gate',
    'on_mom',
    'on_weak',
    'on_bond',
    'on_rz',
    'on_cap',
    'on_gfsi_above',
]
KS = ['red', 'red_ad', 'blue', 'yellow', 'top', 'stress', 'above', 'tri', 'gfsi', 'rzwin', 'bbconf', 'bbfall']


def work(a):
    kind, k, n = a
    from upstream import Data, Engine, Up

    D = Data()
    E = Engine(D)
    U = Up(D)
    out = []
    rng = np.random.default_rng([20261222, 2, 2, k]) if kind == 'P' else np.random.default_rng([20261222, 77, k])
    for i in range(n):
        p, u = draw(rng, 'both', 2 if kind == 'P' else 1)
        if kind == 'M':
            p.update({s: int(rng.random() < 0.5) for s in SW})
        S = U.signals(u, p.get('rz_days', 63))
        tg = E.targets(dict(__import__('core').BASE, **p), S)
        m = E.run(p, S=S, tg=tg, full=True)
        r = (m['nav'][1:] / m['nav'][:-1] - 1).astype(np.float32)
        out.append(
            (
                kind,
                k * n + i,
                float(m['sharpe']),
                float(m['mdd']),
                float(m['g']),
                r,
                tg[0].astype(np.float32),
                tg[2].astype(np.int64),
                tg[3].astype(np.int8),
                {q: np.packbits(S[q]) for q in KS},
                S.get('tdc', D.tdc).astype(np.float32),
                p,
            )
        )
        if i % 60 == 0:
            E._c.clear()
            U.c.clear()
            U.bw.c.clear()
            U.cr.pc = {q: v for q, v in U.cr.pc.items() if q == 252}
    return out


if __name__ == '__main__':
    J = [('P', k, 125) for k in range(16)] + [('M', k, 125) for k in range(8)]
    R = []
    with mp.Pool(4) as P:
        for o in P.imap(work, J):
            R += o
            print(len(R), flush=True)
    R.sort(key=lambda x: (x[0] != 'P', x[1]))
    W = ROB + '/work/'
    np.savez(
        W + 'pool_ret.npz',
        ret=np.stack([x[5] for x in R]),
        kind=np.array([x[0] for x in R]),
        sharpe=np.array([x[2] for x in R]),
        mdd=np.array([x[3] for x in R]),
        g=np.array([x[4] for x in R]),
    )
    pickle.dump(
        [dict(kind=x[0], exp=x[6], src=x[7], sel=x[8], S=x[9], tdc=x[10], p=x[11], sharpe=x[2]) for x in R],
        open(W + 'pool_tg.pkl', 'wb'),
    )
    print('done', len(R))
