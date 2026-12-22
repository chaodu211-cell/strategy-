"""D7 分块自助（平稳自助，平均块长 63 天；21/126 天作敏感性），与 QQQ 同日配对抽样。另做「扣掉参数乐观」的版本：每次从 C2 两层±1格的配置里随机取一组。"""

import sys
from core import *
import numba as nb, multiprocessing as mp


@nb.njit(cache=True)
def boot(X, n, H, blk, seed):
    """X: T×2 (策略, QQQ)。→ n×4: 策略g, 策略mdd, 夏普, QQQ g"""
    np.random.seed(seed)
    T = X.shape[0]
    out = np.empty((n, 5))
    for b in range(n):
        i = np.random.randint(T)
        a = 0.0
        q = 0.0
        pk = 0.0
        dd = 0.0
        s = 0.0
        s2 = 0.0
        qpk = 0.0
        qd = 0.0
        for t in range(H):
            if np.random.random() < 1 / blk:
                i = np.random.randint(T)
            r = X[i, 0]
            a += np.log1p(r)
            q += np.log1p(X[i, 1])
            s += r
            s2 += r * r
            pk = max(pk, a)
            dd = min(dd, a - pk)
            qpk = max(qpk, q)
            qd = min(qd, q - qpk)
            i = (i + 1) % T
        m = s / H
        v = (s2 / H - m * m) * H / (H - 1)
        out[b] = (a / H * 252, np.exp(dd) - 1, m / np.sqrt(v) * 252**0.5, q / H * 252, np.exp(qd) - 1)
    return out


def job(a):
    nm, blk, H, seed, n, which = a
    D = Data()
    rq = D.rq[D.start + 1 :]
    if which == 'base':
        X = np.c_[Engine(D).run(full=True)['nav'], np.r_[1, np.cumprod(1 + rq)]]
        X = X[1:] / X[:-1] - 1
        return a[:3], boot(np.ascontiguousarray(X), n, H, blk, seed)
    R = np.load(W + '/pool_ret.npz')
    K = R['kind'] == 'P'
    M = R['ret'][K].astype(float)
    rng = np.random.default_rng(seed)
    o = [
        boot(
            np.ascontiguousarray(np.c_[M[rng.integers(len(M))], rq]), max(1, n // 400), H, blk, int(rng.integers(2**31))
        )
        for _ in range(400)
    ]
    return a[:3], np.vstack(o)


if __name__ == '__main__':
    J = [
        ('基准', b, H, 20261222 + s, 2500, 'base')
        for b, H in ((63, 252), (63, 756), (63, 1260), (63, 5024), (21, 756), (126, 756), (21, 5024), (126, 5024))
        for s in range(4)
    ]
    if len(sys.argv) > 1:
        J = [('随机参数', 63, H, 7 + s, 2500, 'pool') for H in (252, 756, 1260, 5024) for s in range(4)]
    R = {}
    with mp.Pool(4) as p:
        for k, o in p.imap(job, J):
            R.setdefault(k, []).append(o)
    O = {}
    for k in sorted(R, key=str):
        a = np.vstack(R[k])
        q = lambda j, *z: '/'.join(f'{np.expm1(np.quantile(a[:,j],x))*100:.0f}%' for x in z)
        O[str(k)] = dict(
            n=len(a),
            under=float((a[:, 0] < a[:, 3]).mean()),
            neg=float((a[:, 0] < 0).mean()),
            dd50=float((a[:, 1] < -0.5).mean()),
            dd40=float((a[:, 1] < -0.4).mean()),
            g=[float(np.quantile(a[:, 0], x)) for x in (0.05, 0.25, 0.5, 0.75, 0.95)],
            s=[float(np.quantile(a[:, 2], x)) for x in (0.025, 0.05, 0.5, 0.95, 0.975)],
            mdd=[float(np.quantile(a[:, 1], x)) for x in (0.05, 0.5, 0.95)],
            qdd=float(np.median(a[:, 4])),
        )
        print(
            f"{k[0]} 块长{k[1]:3d} 期限{k[2]/252:4.0f}年 n={len(a)} 年化5/50/95% {q(0,.05,.5,.95)} 夏普2.5/50/97.5% {np.quantile(a[:,2],.025):.2f}/{np.median(a[:,2]):.2f}/{np.quantile(a[:,2],.975):.2f} 回撤中位{np.median(a[:,1])*100:.0f}% 最差5%{np.quantile(a[:,1],.05)*100:.0f}% P(跑输QQQ){(a[:,0]<a[:,3]).mean():.1%} P(亏){(a[:,0]<0).mean():.1%} P(回撤<−40%){(a[:,1]<-.4).mean():.1%} P(<−50%){(a[:,1]<-.5).mean():.1%}"
        )
    json.dump(O, open(W + ('/d7_pool.json' if len(sys.argv) > 1 else '/d7.json'), 'w'), ensure_ascii=False)
