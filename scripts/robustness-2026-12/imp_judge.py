"""按 improve-plan.md 的验收线判定，并定系数。误差范围 = 对随机参数组重抽 200 次的 5%~95%。
python3 imp_judge.py 202 / 203"""

from imp_main import *

tag = int(sys.argv[1]) if len(sys.argv) > 1 else 202
X = np.load(f'{W}/imp_main_{tag}.npy')
CU = [len(ROWS) + i for i in range(len(GA))]
XI = {n: len(ROWS) + len(GA) + j for j, n in enumerate(XTRA)}
rng = np.random.default_rng([20261222, tag, 5])
A_, B_ = SEG['full']


def pre(X):
    """先把每组参数的破线率、路径年化取出来，重抽样时只重排"""
    t = (X[:, :, :, A_ + 1 : B_ : 2] < -0.5).mean(-1)
    return t


T = pre(X)
C = X[:, :, :, A_:B_:2]
half = lambda a: 0.5 * a[0] + 0.5 * float(np.mean(a[1:]))
BT = [rng.integers(0, len(X), len(X)) for _ in range(200)]


def score_rows(rows, ix=None):
    """→ [(破 −50%, 年化中位)]"""
    ix = slice(None) if ix is None else ix
    q = T[ix][:, rows].mean(0)
    m = np.median(C[ix][:, rows].transpose(1, 2, 0, 3).reshape(len(rows), 5, -1), -1)
    return np.array([[half(a), half(b)] for a, b in zip(q, m)])


def interp(cut, q):
    return float(np.interp(q, np.maximum.accumulate(cut[:, 0]) + np.arange(len(cut)) * 1e-9, cut[:, 1]))


keep = [RI[c, f, s, k] for c in CORE for f in (0.85, 0.75) for s, k in SL]
full = score_rows(CU + keep)
boot = [score_rows(CU + keep, ix) for ix in BT]
E0 = {}
for j, i in enumerate(keep):
    v = full[len(CU) + j]
    e = v[1] - interp(full[: len(CU)], v[0])
    b = [z[len(CU) + j][1] - interp(z[: len(CU)], z[len(CU) + j][0]) for z in boot]
    E0[ROWS[i]] = (v[0], v[1], e, *np.quantile(b, [0.05, 0.95]))


def seg_edge(i, seg):
    q, m = sc(X, i, seg=seg)
    return m - same_risk(X, CU, q, seg=seg)[0]


pp = lambda x: f'{x*100:+.1f}'
yes = lambda b: '✓' if b else '✗'
O = dict(judge={}, table={}, tag=tag)
if tag == 203:
    print('换种子：和直接缩仓比（5%~95%），×0.75 与 ×0.85')
    for m in MAIN:
        for k in (0.5, 1.0, 0.0):
            a, b = E0['P', 0.75, m, k], E0['P', 0.85, m, k]
            O['judge'][f'{m} {k}'] = dict(e75=a, e85=b)
            print(f'{m} 超额 {k:.0%} | {pp(a[2])}（{pp(a[3])}~{pp(a[4])}） {pp(b[2])}（{pp(b[3])}~{pp(b[4])}）')
if tag == 202:
    print('编号 | ×0.75：和直接缩仓比（5%~95%） ×0.85 | 前半 后半（×0.85） | 零超额 | 各情形破 −50% 最多多出（两档） | 1 2 3 4 5')
    NB = {m: [n for n in BASKET if n.startswith(m + ' ')] for m in MAIN}
    ok_ = {}
    for m in MAIN + ['r1']:
        r = (lambda f, k: ('r1', f, 'BIL', 1.0)) if m == 'r1' else (lambda f, k: ('P', f, m, k))
        a, b = E0[r(0.75, 0.5)], E0[r(0.85, 0.5)]
        h = [seg_edge(RI[r(f, 0.5)], s) - seg_edge(RI['P', f, 'BIL', 1.0], s) for f in (0.85, 0.75) for s in ('one', 'two')]
        z = [] if m == 'r1' else [E0[r(f, 0.0)][2] for f in (0.75, 0.85)]
        w = max(tails(X, RI[r(f, 0.5)], wi) - tails(X, RI['P', f, 'BIL', 1.0], wi) for f in (0.75, 0.85) for wi in range(5))
        nb_ = [] if m == 'r1' else [(n, E0['P', f, n, 0.5][2]) for n in NB[m] for f in (0.75, 0.85)]
        c = [a[2] >= 0.01 and b[2] >= 0.01 and a[3] > 0 and b[3] > 0, min(h) >= 0, None if m == 'r1' else min(z) >= -0.01, w <= 0.01, None if m == 'r1' else min(v for _, v in nb_) > 0]
        ok_[m] = all(v is not False for v in c)
        O['judge'][m] = dict(e75=a, e85=b, half=h, zero=z, worst=w, nb=nb_, ok=[None if v is None else bool(v) for v in c])
        print(f"{m} | {pp(a[2])}（{pp(a[3])}~{pp(a[4])}） {pp(b[2])}（{pp(b[3])}~{pp(b[4])}） | {pp(h[0])} {pp(h[1])}（×0.75：{pp(h[2])} {pp(h[3])}） | {' '.join(pp(v) for v in z)} | {pp(w)} | " + ' '.join('—' if v is None else yes(v) for v in c))
        if nb_:
            print('    相邻：' + '；'.join(f'{n} {pp(v)}' for n, v in nb_))

qq = X[:, XI['QQQ', 1.0]]
q0 = tails(X, XI['QQQ', 1.0], 0)
print(f'一直拿着 QQQ：破 −50% {q0:.1%}，五年年化中位 {meds(X, XI["QQQ", 1.0], 0):.1%}')
print('组合 | 系数 | 破 −50%（N / 失灵） | 破 −40% | 年化中位（N / 失灵） | 最差 5% 的五年（N / 失灵） | 五年内最大回撤中位')
lst = [('Exeter 现行', XI['Exeter', 1.0]), ('Exeter ×0.75', XI['Exeter', 0.75])]
for c in CORE:
    for s, k in SL:
        if s == 'BIL' or s in MAIN:
            lst += [(f'{c} + {s}{"" if s == "BIL" else f"（超额 {k:.0%}）"} ×{f}', RI[c, f, s, k]) for f in F5]
for n, i in lst:
    t = [tails(X, i, w) for w in range(5)]
    t4 = [tails(X, i, w, -0.4) for w in range(5)]
    g = [meds(X, i, w) for w in range(5)]
    lo = [meds(X, i, w, q=0.05) for w in range(5)]
    dd = [float(np.median(X[:, i, w, A_ + 1 : B_ : 2])) for w in range(5)]
    O['table'][n] = dict(tail=t, tail40=t4, med=g, lo=lo, dd=dd, q=half(t), g=half(g), l=half(lo))
    if n.startswith('r1 + s') or ('（超额' in n and '50%' not in n and '+ s2' not in n):
        continue  # 只留在 json 里
    print(f'{n:28s} {half(t):5.1%}（{t[0]:.1%} / {np.mean(t[1:]):.1%}） {half(t4):4.0%} | {half(g):.1%}（{g[0]:.0%} / {np.mean(g[1:]):.0%}） | {half(lo):.0%}（{lo[0]:.0%} / {np.mean(lo[1:]):.0%}） | {half(dd):.0%}')
json.dump(O, open(f'{W}/imp_judge_{tag}.json', 'w'), ensure_ascii=False, default=float)
