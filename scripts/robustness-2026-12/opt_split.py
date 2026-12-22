"""方案外：全参数集成的好处来自哪一层。只让一族参数在 16 份之间不同，其余跟中心一样。"""

import sys, time
import multiprocessing as mp
from opt_ens import *
from opt_judge import table

pre = lambda *k: np.array([g['layer'] == 'upstream' and g['name'].startswith(k) for g in GR])
FAM = {
    '最优拟合': pre('red', 'w_', 'vix_anchor', 'blue', 'tdc'),
    '其中红点': pre('red', 'w_', 'vix_anchor'),
    '其中蓝点': pre('blue'),
    '其中黄点': pre('tdc'),
    'CCC 与 BB': pre('ccc', 'bb'),
    'GFSI': pre('gf_'),
    '盈利修正与长债': pre('rz', 'bond'),
    '四个上游一起': pre(''),
    '四个上游，不挪红点配方': pre('') & ~pre('w_', 'vix_anchor', 'red_pctwin', 'blue_erpcap'),
    '上游 + 策略层': np.ones(len(GR), bool),
}


def work(a):
    k, n = a
    g = setup()
    rng = np.random.default_rng([20261222, 94, k])
    o = []
    for i in range(n):
        x = rng.uniform(-1, 1, len(GR))
        ds = [rng.uniform(-1, 1, len(GR)) for _ in range(K)]
        c = at(x)
        mixes = {'base': [c + (1.0,)]}
        for f, mask in FAM.items():
            mixes[f] = [at(np.clip(x + d * mask, -2, 2)) + (1 / K,) for d in ds]
        o.append(run_mix(g, World(rng, g['D']), mixes, c[0]['band']))
        tidy(g)
    return np.array(o)


if __name__ == '__main__':
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 160
    t = time.time()
    with mp.Pool(4) as P:
        X = np.concatenate(P.map(work, [(k, 4) for k in range(n // 4)], chunksize=1))
    np.save(W + '/opt_split.npy', X)
    print(X.shape, '%.0f 秒' % (time.time() - t))
    R = table(X, ['base'] + list(FAM), None, {})
    for f in FAM:
        o = R[f]
        dt = ' '.join(f'{(a-b)*100:+5.1f}' for a, b in zip(o['tail'], o['tail0']))
        print(f"{f:12s} 破−50% {o['q0']:.1%} → {o['q']:.1%} | 年化 {o['g']:.1%}（现行 {o['g0']:.1%}），比同样风险的减仓 {o['edge']*100:+.1f} | {dt}")
    json.dump(R, open(W + '/opt_split.json', 'w'), ensure_ascii=False)
