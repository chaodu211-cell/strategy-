"""D4 PBO（CSCV 16 段）、D5 逐年滚动重选、D6 DSR 曲线。用 pool.py 的配置池 + 基准。"""

import sys
from core import *
from scipy.stats import norm, skew, kurtosis
from stats import pbo, sh

D = Data()
E = Engine(D)
b = E.run(full=True)
rb = (b['nav'][1:] / b['nav'][:-1] - 1).astype(np.float64)
dt = D.dates[D.start + 1 :]
P = np.load(W + '/pool_ret.npz')
R = P['ret'].astype(np.float64)
K = P['kind']
O = {}
rq = D.rq[D.start + 1 :]

sets = {'P 参数±2格 2000': R[K == 'P'], 'M 模块开关×参数 1000': R[K == 'M'], 'P+M+基准': np.vstack([R, rb])}
print('=== D4 PBO（CSCV 16 段，12870 种切法）')
for n, m in sets.items():
    for c in ('sharpe', 'g'):
        q = pbo(m.T, crit=c)
        O[f'pbo|{n}|{c}'] = q
        print(
            f"{n:20s} 按{'夏普' if c=='sharpe' else '对数增长'}选 PBO={q['pbo']:.3f} 样本外分位中位{q['rank']:.2f} 样本内最优→样本外 {q['is_']:.2f}→{q['oos']:.2f}（全体中位 {q['med']:.2f}） 样本外为负{q['loss']:.1%}"
        )
print('=== D5 逐年滚动重选（每年初用此前全部数据挑最好的一组，做当年；不含基准本身）')
yr = dt.astype('datetime64[Y]').astype(int) + 1970


def wf(M, first, crit, win=None):
    out = []
    pk = []
    for y in range(first, 2027):
        h = yr < y
        if win:
            h &= yr >= y - win
        X = M[:, h]
        s = sh(X, 1) if crit == 'sharpe' else np.log1p(X).mean(1)
        k = int(np.argmax(s))
        pk.append(k)
        out.append(M[k][yr == y])
    r = np.concatenate(out)
    return r, pk


for n, m in list(sets.items())[:2] + [('P+M', R)]:
    for c in ('sharpe', 'g'):
        for first, win in ((2012, None), (2012, 5)):
            r, pk = wf(m, first, c, win)
            z = yr >= first
            g = np.log1p(r).mean() * 252
            gb = np.log1p(rb[z]).mean() * 252
            nv = np.cumprod(1 + r)
            dd = (nv / np.maximum.accumulate(nv) - 1).min()
            med = np.median(np.log1p(m[:, z]).mean(1) * 252)
            O[f'wf|{n}|{c}|{win}'] = dict(
                g=float(g),
                gb=float(gb),
                ratio=float(g / gb),
                sharpe=float(sh(r)),
                sb=float(sh(rb[z])),
                mdd=float(dd),
                med=float(med),
                uniq=len(set(pk)),
            )
            print(
                f"{n:20s} 按{'夏普' if c=='sharpe' else '增长'} {'全部历史' if not win else f'近{win}年'}：g {g:.3f} / 基准 {gb:.3f} = {g/gb:.0%} 夏普 {sh(r):.2f}/{sh(rb[z]):.2f} 回撤 {dd:.1%} 随机一组中位 g {med:.3f} 换了{len(set(pk))}组"
            )
# 基准在每个历史时点会不会被选中：基准在 P 里、按当时夏普的分位
q = []
for y in range(2012, 2027):
    h = yr < y
    q.append((y, float((sh(R[K == 'P'][:, h], 1) < sh(rb[h])).mean())))
print('基准参数在当年初（只看此前数据）排在随机参数里的分位：', ' '.join(f'{y}:{v:.0%}' for y, v in q))
O['base_rank'] = q
print('=== D6 DSR')
T = len(rb)
s = rb.mean() / rb.std(ddof=1)
g3 = skew(rb)
g4 = kurtosis(rb, fisher=False)
se = np.sqrt((1 - g3 * s + (g4 - 1) / 4 * s * s) / (T - 1))
print(
    f'日夏普 {s:.4f} 偏度 {g3:.2f} 峰度 {g4:.1f} 年化夏普标准误 {se*252**.5:.3f}  PSR(>0) {norm.cdf(s/se):.6f}  PSR(>QQQ 0.764) {norm.cdf((s-.764/252**.5)/se):.5f}'
)
em = np.euler_gamma
O['dsr'] = []
for nm, v in (
    ('零假设 1/T', 1 / (T - 1)),
    ('P 池的离散度', R[K == 'P'].mean(1).__truediv__(R[K == 'P'].std(1, ddof=1)).var()),
    ('M 池的离散度', R[K == 'M'].mean(1).__truediv__(R[K == 'M'].std(1, ddof=1)).var()),
):
    t = []
    for N in (10, 100, 1000, 10000, 100000, 1000000):
        s0 = np.sqrt(v) * ((1 - em) * norm.ppf(1 - 1 / N) + em * norm.ppf(1 - 1 / (N * np.e)))
        d = norm.cdf((s - s0) / se)
        t.append((N, float(s0 * 252**0.5), float(d)))
    O['dsr'].append((nm, float(np.sqrt(v * 252)), t))
    print(
        f'{nm:12s} 试验间年化夏普标准差 {np.sqrt(v*252):.3f}：',
        ' '.join(f'N={N:.0e} 门槛{a:.2f} DSR {d:.3f}' for N, a, d in t),
    )
json.dump(O, open(W + '/d456.json', 'w'), ensure_ascii=False)
