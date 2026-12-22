"""方案外：各条「比同样风险的减仓多多少」的误差范围（对随机参数组重抽 400 次）。"""

from opt_combo import *
from opt_single import KEYS, NAMES, TARGET

rng = np.random.default_rng([20261222, 95])


def edges(X, V, v, tg, n=400):
    o = []
    for _ in range(n):
        Z = X[rng.integers(0, len(X), len(X))]
        q, g = score(Z, V.index(v), tg)
        o.append((g - versus_cut(q, [score(Z, len(V) + f, tg) for f in range(len(FS))])[1], q / score(Z, V.index('base'), tg)[0] - 1))
    return np.quantile(o, [0.05, 0.5, 0.95], axis=0)


O = {}
A = [1, 2, 3, 4]
if __name__ == '__main__':
    X1, X2, X3 = (np.load(f'{W}/{f}.npy') for f in ('opt_single', 'opt_ens', 'opt_combo'))
    J = [('单项', X1, KEYS, k, TARGET.get(k, A), NAMES[k]) for k in NAMES]
    J += [('单项·按全部失灵情形', X1, KEYS, k, A, NAMES[k]) for k in ('a1', 'b3')]
    J += [('集成', X2, ['base', 'c2', 'c2-', 'c3', 'c3-'], k, A, k) for k in ('c2', 'c2-', 'c3')]
    J += [('组合', X3, list(NM), k, A, NM[k]) for k in NM if k != 'base']
    for grp, X, V, k, tg, n in J:
        e = edges(X, V, k, tg)
        O[f'{grp}|{k}'] = e.tolist()
        print(f'{grp:14s} {n:16s} 比同样风险的减仓 {e[1,0]*100:+.1f}（{e[0,0]*100:+.1f} ~ {e[2,0]*100:+.1f}）  破−50% 概率相对变化 {e[1,1]:+.0%}（{e[0,1]:+.0%} ~ {e[2,1]:+.0%}）')
    json.dump(O, open(W + '/opt_ci.json', 'w'), ensure_ascii=False)
