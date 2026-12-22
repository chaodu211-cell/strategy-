"""收尾核对：PBO 函数自检、折扣后的未来分布、年份集中度、近期反事实、近 40 天。"""

import sys
from core import *
import multiprocessing as mp, pandas as pd

from d7_boot import boot
from stats import pbo


def fut(a):
    k, H, seed = a
    R = np.load(W + '/haircut_ret.npz')[k].astype(float)
    D = Data()
    rq = D.rq[D.start + 1 :]
    rng = np.random.default_rng([7, int(k), H, seed])
    return (
        k,
        H,
        np.vstack(
            [
                boot(np.ascontiguousarray(np.c_[R[rng.integers(len(R))], rq]), 10, H, 63, int(rng.integers(2**31)))
                for _ in range(250)
            ]
        ),
    )


if __name__ == '__main__':
    rng = np.random.default_rng(1)
    T = 5024
    z = rng.normal(0, 0.01, (T, 300))
    p = [pbo(rng.normal(0, 0.01, (T, 300)))['pbo'] for _ in range(6)]
    print('PBO 自检：纯噪声', np.round(p, 2), '平均 %.2f（应≈0.5）' % np.mean(p))
    z[:, 7] += 0.001
    print('有一条真的好：%.3f（应≈0）' % pbo(z)['pbo'])
    D = Data()
    E = Engine(D)
    b = E.run(full=True)
    d = pd.DatetimeIndex(D.dates[D.start + 1 :])
    lr = pd.Series(np.log(b['nav'][1:] / b['nav'][:-1]), d)
    y = lr.groupby(d.year).sum()
    t = y.sum()
    print(
        '年份占对数增长：',
        {int(k): f'{v/t:.0%}' for k, v in y.sort_values(ascending=False).head(6).items()},
        '前三年合计 %.0f%%' % (100 * y.nlargest(3).sum() / t),
        '总 %.2f' % t,
    )
    a = D.idx['2026-10-27']
    m = E.run(dict(max_weight=1.0), full=True)
    f = lambda m, i, j: (m['nav'][j - D.start] / m['nav'][i - D.start] - 1) * 100
    print('10-28→12-21 现行配置 %.1f%%，不融资 %.1f%%' % (f(b, a + 1, D.n - 1), f(m, a + 1, D.n - 1)))
    R = {}
    with mp.Pool(4) as P:
        for k, H, o in P.imap(
            fut, [(k, H, s) for k in ('0', '1', '3') for H in (252, 756, 1260) for s in range(2)]
        ):
            R.setdefault((k, H), []).append(o)
    N = {'0': '参数随机', '1': '+执行摩擦', '3': '+红点失灵、不融资'}
    O = {}
    for (k, H), v in sorted(R.items()):
        a = np.vstack(v)
        q = lambda j, x: np.expm1(np.quantile(a[:, j], x)) * 100
        O[f'{k}|{H}'] = dict(
            n=len(a),
            cagr=[float(q(0, x)) for x in (0.05, 0.25, 0.5, 0.75, 0.95)],
            under=float((a[:, 0] < a[:, 3]).mean()),
            neg=float((a[:, 0] < 0).mean()),
            dd40=float((a[:, 1] < -0.4).mean()),
            dd50=float((a[:, 1] < -0.5).mean()),
            ddmed=float(np.median(a[:, 1])),
            dd5=float(np.quantile(a[:, 1], 0.05)),
        )
        print(
            f"{N[k]:14s} {H//252}年 n={len(a)} 年化 5/50/95% {q(0,.05):.0f}/{q(0,.5):.0f}/{q(0,.95):.0f} P(输QQQ) {(a[:,0]<a[:,3]).mean():.0%} P(亏) {(a[:,0]<0).mean():.0%} 回撤中位 {np.median(a[:,1])*100:.0f}% P(<−40%) {(a[:,1]<-.4).mean():.0%} P(<−50%) {(a[:,1]<-.5).mean():.0%}"
        )
    json.dump(O, open(W + '/future.json', 'w'))
