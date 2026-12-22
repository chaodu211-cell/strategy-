"""方案外：推荐版的最终检验。
16 套信号参数只挪「每天已经公布的数据就能算」的 23 个（红、蓝、黄点的门槛与持续天数，CCC，GFSI）；
红点配方、蓝点 ERP 上限、盈利修正、BB、长债、策略层都不动。每个参数在 ±1 格里均匀分层取 16 个值，随机配对。
取平均的版本再平衡带用 0.10（见 opt_band.py）。七五折 = 全部目标（含封顶以后的）乘 0.75，其余放 BIL。"""

import sys, time
import multiprocessing as mp
from opt_ens import *
from opt_judge import table

FIX = ('w_', 'vix_anchor', 'red_pctwin', 'blue_erpcap', 'rz_', 'bb_', 'bond_')
SIG = np.array([g['layer'] == 'upstream' and not g['name'].startswith(('bb_', 'bond_')) for g in GR])  # 34 个
PUB = np.array([g['layer'] == 'upstream' and not g['name'].startswith(FIX) for g in GR])
NR = {
    'base': '现行', 'base75': '七五折', 'base50': '五折', 'P': '16 套平均', 'P75': '16 套平均 + 七五折', 'P50': '16 套平均 + 五折',
    'P8': '8 套平均', 'S': '34 个参数都挪的 16 套', 'a1+b3+S': '三条一起（34 个参数）', 'b3+P75': '16 套平均 + 七五折 + 轮动减半',
}  # fmt: skip
CR = ['P', 'S', 'a1+b3+S']
SR = [(n, f) for n in CR for f in FS]
SCALE = {n: int(n[-2:]) / 100 for n in NR if n[-2:] in ('75', '50')}
BAND = {n: 0.4 if 'P' in n or 'S' in n else SCALE.get(n, 1) for n in NR}  # 现行缩仓：带子同比例缩，和原来同一天交易


def strata(rng, x, k=K):
    """中心 x 周围的 k 套上游参数：每个参数 ±1 格等分 k 段，各取一个"""
    L = np.array([(rng.permutation(k) + rng.random(k)) / k * 2 - 1 for _ in GR]).T
    return [at(np.clip(x + l * PUB, -2, 2))[1] for l in L]


def signal_sets(rng, x, k=K):
    """中心 x 周围的 k 套上游参数：34 个都挪，独立均匀抽（对照用）"""
    return [at(np.clip(x + rng.uniform(-1, 1, len(GR)) * SIG, -2, 2))[1] for _ in range(k)]


def land(name, centre, ms):
    """→ [(策略参数, 上游参数, 份额)]。轮动减半 = 一半的份只做 QQQ，不额外加份数"""
    p, u0 = centre
    q = dict(p, **lim(p, 3)) if 'a1' in name else p
    if 'S' not in name:
        return [(q, u0, 0.5), (dict(q, on_mom=0), u0, 0.5)] if 'b3' in name else [(q, u0, 1.0)]
    return [(dict(q, on_mom=0) if 'b3' in name and i % 2 else q, u, 1 / len(ms)) for i, u in enumerate(ms)]


def rec(name, centre, ms, full):
    name = name.replace('75', '').replace('50', '')  # 折扣在 run_mix 的 scales 里乘
    if 'S' in name:
        return land(name, centre, full)
    return land(name.replace('P8', 'S').replace('P', 'S'), centre, ms[::2] if name == 'P8' else ms)


def work(a):
    k, n, h, tag = a
    g = setup()
    rng = np.random.default_rng([20261222, tag, k])
    o = []
    for i in range(n):
        x = rng.uniform(-1, 1, len(GR))
        c, ms, full = at(x), strata(rng, x), signal_sets(rng, x)
        o.append(run_mix(g, World(rng, g['D'], h), {m: rec(m, c, ms, full) for m in NR}, c[0]['band'], sizes=SR, bands=BAND, scales=SCALE))
        tidy(g)
    return np.array(o)


if __name__ == '__main__':
    h, n, tag, out = (252, 240, 110, 'opt_rec1y') if sys.argv[1:] == ['1y'] else (H, 360, 109, 'opt_rec')
    t = time.time()
    with mp.Pool(4) as P:
        X = np.concatenate(P.map(work, [(k, 5, h, tag) for k in range(n // 5)], chunksize=1))
    np.save(f'{W}/{out}.npy', X)
    print(X.shape, '%.0f 秒' % (time.time() - t))
