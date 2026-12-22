"""优化候选的公共部分：几份配置的目标仓位取平均、五种情形、配对重抽样、与「直接减仓」比。
方案与验收标准见 docs/robustness-2026-12/optimize-plan.md。"""

from core import *
import pandas as pd
from paths import ROB
from upstream import Up
from c2_joint import draw

OTHERS = (
    'XLK VGT IYW IGV XLF XLE XLV XLI XLY XLP XLU XLB IBB XBI OIH XHB ITB XRT IYT KRE KBE IYR IYZ GDX '
    'IWM MDY SPY EFA EEM EWJ FXI EWZ EWG EWT'
).split()
WORLDS = ['N', 'F1', 'F2', 'F3', 'F4']
WNAME = dict(N='信号都还灵', F1='红点失灵', F2='轮动失灵', F3='信用数据失灵', F4='抄底失灵')
FS = np.round(np.arange(0.2, 1.001, 0.05), 2)  # 直接减仓的刻度
H, BLOCK, REP = 1260, 63, 4


@nb.njit(cache=True)
def _nav2(ret, cost, days, tool, lev, bil, X, ent, start, end, sig_end, band, cmult, rate, delay):
    """与 core._nav 相同，只是 QQQ、SOXX 两边可以同时有仓位。X[t] = 两边的目标敞口"""
    m = ret.shape[1]
    nav = np.empty(end - start + 1)
    hold = np.empty(end - start + 1)
    turn = 0.0
    h = np.zeros(m)
    w = np.zeros(m)
    i = min(start - 1 - delay, sig_end)
    tot = 0.0
    for a in range(2):
        j = tool[i, a]
        if j >= 0:
            h[j] += X[i, a] / lev[j]
            tot += X[i, a] / lev[j]
    h[bil] += 1 - tot
    for t in range(start, end + 1):
        i = min(t - 1 - delay, sig_end)
        if t > start:
            for k in range(m):
                if k == bil and h[k] < 0:
                    h[k] -= -h[k] * rate[t] * days[t] / 365
                elif h[k] != 0:
                    h[k] *= 1 + ret[t, k]
        N = h.sum()
        if not N > 0:
            nav[t - start :] = 1e-300
            hold[t - start :] = 0
            return nav, hold, turn
        if t > start:
            w[:] = 0
            wt = 0.0
            for a in range(2):
                j = tool[i, a]
                if j >= 0:
                    w[j] += X[i, a] / lev[j]
                    wt += X[i, a] / lev[j]
            w[bil] += 1 - wt
            mx = 0.0
            diff = False
            tot = 0.0
            for k in range(m):
                b = h[k] / N
                d = abs(w[k] - b)
                mx = max(mx, d)
                if (w[k] > 1e-9) != (b > 1e-9):
                    diff = True
                tot += d
            p = min(max(0, t - 2 - delay), sig_end)
            if (ent[i] and i != p and mx > 1e-9) or mx > band + 1e-12 or diff:
                c = 0.0
                bb = h[bil] / N
                for k in range(m):
                    d = abs(w[k] - h[k] / N)
                    if d > 0 and not (k == bil and (bb < 0 or w[bil] < 0)):
                        c += d * cost[t, k]
                N *= 1 - c * cmult
                for k in range(m):
                    h[k] = w[k] * N
                turn += tot / 2
        nav[t - start] = N
        g = 0.0
        for k in range(m):
            g += h[k] / N * lev[k]
        hold[t - start] = g
    return nav, hold, turn


class Mix:
    """sleeves = [(参数, 信号, 份额)]；目标按份额取平均，smooth 天平滑，最后整体乘 scale，其余放 BIL"""

    def __init__(s, E):
        s.E, s.c = E, {}

    def one(s, p, S):
        k = (tuple(sorted(p.items())), id(S))
        if k not in s.c:
            q = dict(BASE, **p)
            exp, win, src, sel, _, _ = s.E.targets(q, S)
            s.c[k] = (exp, sel, (src >= 0) & (src != np.r_[-2, src[:-1]]), S)  # 留住 S，id 才不会被重用
        return s.c[k]

    def target(s, sleeves, smooth=1):
        X = np.zeros((s.E.D.n, 2))
        ent = np.zeros(s.E.D.n, bool)
        for p, S, w in sleeves:
            exp, sel, e, _ = s.one(p, S)
            X[:, 0] += w * exp * (sel == 0)
            X[:, 1] += w * exp * (sel == 1)
            ent |= e
        if smooth > 1:
            Y, e2 = X.copy(), ent.copy()
            for k in range(1, smooth):
                Y[k:] += X[:-k]
                Y[:k] += X[:k]
                e2[k:] |= ent[:-k]
            X, ent = Y / smooth, e2
        return X, ent

    def run(s, sleeves, smooth=1, band=0.25, delay=0, cost_mult=1.0, rate=None, scale=1.0):
        D = s.E.D
        X, ent = s.target(sleeves, smooth)
        X = X * scale
        rt = np.full(D.n, 0.05) if rate is None else rate
        nav, hold, turn = _nav2(
            np.nan_to_num(D.ret), np.nan_to_num(D.cost, nan=0.002), D.days, D.tool, D.lev, D.b,
            X, ent, D.start, D.n - 1, D.sig_end, band, cost_mult, rt, delay,
        )  # fmt: skip
        return nav, hold, turn, X


def dff_rate(D, add=0.025):
    y = pd.to_numeric(pd.read_csv(ROB + '/dl/fred/DFF.csv', index_col=0, parse_dates=True).iloc[:, 0], errors='coerce')
    y = y.dropna()
    i = pd.DatetimeIndex(D.dates)
    return y.reindex(i.union(y.index)).ffill().reindex(i).values / 100 + add


class Swap:
    """F2：SOXX 换成别的 ETF，用公式合成 3 倍；QQQ 那一边不变"""

    def __init__(s, D):
        s.c = {}
        i = pd.DatetimeIndex(D.dates)
        tb = pd.to_numeric(pd.read_csv(ROB + '/dl/fred/DTB3.csv', index_col=0, parse_dates=True).iloc[:, 0], errors='coerce')
        tb = tb.dropna()
        s.i, s.tb = i, tb.reindex(i.union(tb.index)).ffill().reindex(i).values / 100 / 252

    def get(s, x):
        if x not in s.c:
            D = Data()
            r = pd.read_csv(f'{ROB}/dl/yahoo/{x}.csv', index_col=0, parse_dates=True).adj.reindex(s.i)
            r = r.ffill(limit=5).pct_change(fill_method=None).values
            r = np.where(np.isfinite(r), r, D.rq)
            j = D.sym.index('SYN_SOXL')
            D.ret[:, D.x] = r
            D.ret[:, j] = 3 * r - 2 * s.tb - 0.0291 / 252
            D.cost[:, j] = 0.0008
            D.tool[:, 1] = j
            D.set_prices(D.rq, r, D.rb)
            s.c[x] = Engine(D)
        return s.c[x]


GROUP = dict(F1=[('red', 'red_ad')], F3=[('top', 'stress', 'above', 'bbconf', 'bbfall')], F4=[('blue',), ('tri',), ('gfsi',)])


class World:
    """一次抽样里五种情形的随机量；同一次抽样的所有改法共用"""

    def __init__(s, rng, D, h=H):
        s.A, s.Z = D.start - 1, D.sig_end + 1
        s.shift = {w: [int(rng.integers(63, s.Z - s.A - 63)) for _ in g] for w, g in GROUP.items()}
        s.asset = OTHERS[int(rng.integers(len(OTHERS)))]
        T = D.n - 1 - D.start
        s.idx = [
            np.concatenate([(a + np.arange(BLOCK)) % T for a in rng.integers(0, T, h // BLOCK)]).astype(np.int64)
            for _ in range(REP)
        ]
        s.c = {}

    def signals(s, w, S):
        if w not in GROUP:
            return S
        k = (w, id(S))
        if k not in s.c:
            o = dict(S)
            for g, n in zip(GROUP[w], s.shift[w]):
                for z in g:
                    x = S[z].copy()
                    x[s.A : s.Z] = np.roll(S[z][s.A : s.Z], n)
                    o[z] = x
            s.c[k] = (o, S)
        return s.c[k][0]


@nb.njit(cache=True)
def _path(r, idx):
    v = pk = 1.0
    dd = 0.0
    for i in idx:
        v *= 1 + r[i]
        pk = max(pk, v)
        dd = min(dd, v / pk - 1)
    return v, dd


def summary(r, W, years):
    """历史年化、回撤、夏普 + REP 条重抽样路径（五年或一年）的年化与回撤"""
    v, dd = _path(r, np.arange(len(r)))
    o = [v ** (1 / years) - 1, dd, r.mean() / r.std(ddof=1) * 252**0.5]
    for i in W.idx:
        v, dd = _path(r, i)
        o += [v ** (252 / len(i)) - 1, dd]
    return o


def years(D):
    return (D.dates[-1] - D.dates[D.start]).astype(int) / 365.25


# ---------- 汇总：X[抽样, 改法, 情形, 指标] ----------
def tail(X, v, w, line=-0.5):
    return float((X[:, v, w][:, 4::2] < line).mean())


def med(X, v, w):
    return float(np.median(X[:, v, w][:, 3::2]))


def score(X, v, target):
    """½ 信号都还灵 + ½ 对应的失灵情形（多个取平均）→ 破 −50% 概率、五年年化中位"""
    a = lambda f: 0.5 * f(X, v, 0) + 0.5 * float(np.mean([f(X, v, w) for w in target]))
    return a(tail), a(med)


def versus_cut(q, base):
    """base = [(概率, 年化)] 随减仓刻度变化；找现行减到同样概率 q 时的年化。返回 (刻度, 年化)"""
    P = np.maximum.accumulate([x[0] for x in base])
    G = np.array([x[1] for x in base])
    if q >= P[-1]:
        return 1.0, float(G[-1])
    P = P + np.arange(len(P)) * 1e-9
    return float(np.interp(q, P, FS)), float(np.interp(q, P, G))
