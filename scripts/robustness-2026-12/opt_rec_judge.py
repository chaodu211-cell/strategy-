"""方案外：推荐版的结果。误差范围 = 对随机参数组重抽 300 次的 5%~95%。"""

from opt_rec import *

X = np.load(W + '/opt_rec.npy')
V, A = list(NR), [1, 2, 3, 4]
nV, nF = len(V), len(FS)
pc = lambda x: ' '.join(f'{a*100:5.1f}' for a in x)
half = lambda x: 0.5 * x[0] + 0.5 * float(np.mean(x[1:]))


def curve(Z, n):
    i0 = nV if n == 'base' else nV + nF + CR.index(n) * nF
    return np.array([score(Z, i0 + i, A) for i in range(nF)]).T


def at_risk(c, q):
    return float(np.interp(q, np.maximum.accumulate(c[0]), c[1]))


rng = np.random.default_rng([20261222, 105])
B = [X[rng.integers(0, len(X), len(X))] for _ in range(300)]
CB = [{n: curve(Z, n) for n in ['base'] + CR} for Z in B]
C0 = {n: curve(X, n) for n in ['base'] + CR}
ci = lambda v: [float(a) for a in np.quantile(v, [0.05, 0.95])]
O = dict(rows={}, risk={}, pair={}, year={})
print(X.shape)
for i, k in enumerate(V + ['QQQ']):
    j = i if k != 'QQQ' else X.shape[1] - 1
    q, m = score(X, j, A)
    e = m - at_risk(C0['base'], q)
    s = [score(Z, j, A) for Z in B]
    ce = ci([b - at_risk(c['base'], a) for (a, b), c in zip(s, CB)])
    r = dict(
        tail=[tail(X, j, w) for w in range(5)], med=[med(X, j, w) for w in range(5)], q=q, g=m, edge=e, ci=ce,
        qci=ci([a for a, _ in s]), gci=ci([b for _, b in s]), hist=[float(np.median(X[:, j, w, 1])) for w in range(5)],
        lo=[float(np.quantile(X[:, j, w][:, 3::2], 0.05)) for w in range(5)], dd=[float(np.median(X[:, j, w][:, 4::2])) for w in range(5)],
        loss=[float((X[:, j, w][:, 3::2] < 0).mean()) for w in range(5)], t40=[tail(X, j, w, -0.4) for w in range(5)],
    )  # fmt: skip
    O['rows'][k] = r
    print(
        f"{NR.get(k, k):24s} 破−50% {q:5.1%}（{r['qci'][0]:.1%}~{r['qci'][1]:.1%}；{pc(r['tail'])}） 年化 {m:.1%}（{pc(r['med'])}） 比同样风险的减仓 {e*100:+.1f}（{ce[0]*100:+.1f}~{ce[1]*100:+.1f}）"
        f" | 五年最差5% {r['lo'][0]:.0%}/{np.mean(r['lo'][1:]):.0%} 回撤中位 {r['dd'][0]:.0%}/{np.mean(r['dd'][1:]):.0%} 破−40% {half(r['t40']):.0%} 亏钱 {half(r['loss']):.1%}"
    )
print('=== 配对差（后者 − 前者）')
for a, b in (('base', 'P'), ('base75', 'P75'), ('base50', 'P50'), ('P8', 'P'), ('P', 'S'), ('P75', 'b3+P75')):
    ia, ib = V.index(a), V.index(b)
    d = [(score(Z, ib, A)[0] - score(Z, ia, A)[0], score(Z, ib, A)[1] - score(Z, ia, A)[1]) for Z in B]
    dq, dg = (O['rows'][b]['q'] - O['rows'][a]['q'], O['rows'][b]['g'] - O['rows'][a]['g'])
    O['pair'][f'{a}|{b}'] = [dq, *ci([x for x, _ in d]), dg, *ci([y for _, y in d])]
    print(f'{NR[a]} → {NR[b]}: 尾部 {dq*100:+.1f}（{ci([x for x,_ in d])[0]*100:+.1f}~{ci([x for x,_ in d])[1]*100:+.1f}） 年化 {dg*100:+.1f}（{ci([y for _,y in d])[0]*100:+.1f}~{ci([y for _,y in d])[1]*100:+.1f}）')
print('=== 同样风险下的年化；与现行缩仓之差')
for q in (0.20, 0.15, 0.10, 0.08, 0.05, 0.03, 0.02):
    r = {n: at_risk(C0[n], q) for n in C0}
    O['risk'][str(q)] = {n: [r[n], r[n] - r['base'], *ci([at_risk(c[n], q) - at_risk(c['base'], q) for c in CB]), float(np.interp(q, np.maximum.accumulate(C0[n][0]), FS))] for n in C0}
    t = [r['a1+b3+S'] - r['P'], *ci([at_risk(c['a1+b3+S'], q) - at_risk(c['P'], q) for c in CB])]
    O['risk'][str(q)]['three-P'] = t
    print(f'{q:.0%}: ' + ' | '.join(f"{NR[n]} {v[0]:.1%}（{v[1]*100:+.1f}；{v[2]*100:+.1f}~{v[3]*100:+.1f}；{v[4]:.0%} 仓）" for n, v in O['risk'][str(q)].items() if n in C0) + f' | 三条一起 − 16 套平均 {t[0]*100:+.1f}（{t[1]*100:+.1f}~{t[2]*100:+.1f}）')
O['curve'] = {n: C0[n].tolist() for n in C0}
if os.path.exists(W + '/opt_rec1y.npy'):
    Y = np.load(W + '/opt_rec1y.npy')
    f = lambda i, w, j, z: float(np.quantile(Y[:, i, w][:, j::2], z))
    print('=== 一年内：N / 失灵平均')
    for i, k in enumerate(V):
        a = {(j, z): [f(i, w, j, z) for w in range(5)] for j in (3, 4) for z in (0.05, 0.02, 0.01)}
        O['year'][k] = {f'{j}|{z}': v for (j, z), v in a.items()}
        sm = lambda j, z: f"{a[j, z][0]:.0%} / {np.mean(a[j, z][1:]):.0%}"
        print(f"{NR[k]:24s} 收益 5% {sm(3, .05)}  1% {sm(3, .01)} | 回撤 5% {sm(4, .05)}  2% {sm(4, .02)}  1% {sm(4, .01)}")
json.dump(O, open(W + '/opt_rec.json', 'w'), ensure_ascii=False)
