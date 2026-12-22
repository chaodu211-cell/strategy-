"""第二轮改进（docs/robustness-2026-12/improve.md）的公共部分。
在 opt、opt_rec 的五种情形上加：每种情形多抽几条五年路径、前后两段分开抽、闲钱换成别的资产。"""

from opt_rec import *
from opt import _path

RP = 24  # 每组参数每种情形抽几条五年路径
GA = np.round(np.arange(0.3, 1.201, 0.05), 2)  # 「16 套平均 × 系数」的刻度
SLEEVE_COST = 0.0005


@nb.njit(cache=True)
def nav3(ret, cost, days, tool, lev, bil, X, ent, start, end, sig_end, band, cmult, rate, delay):
    """与 opt._nav2 相同，多返回每天收盘后 BIL 的占比（负数 = 借钱）"""
    m = ret.shape[1]
    nav = np.empty(end - start + 1)
    cash = np.zeros(end - start + 1)
    turn = np.zeros(end - start + 1)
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
            return nav, cash, turn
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
                turn[t - start] = tot / 2
        nav[t - start] = N
        cash[t - start] = h[bil] / N
    return nav, cash, turn


class World2(World):
    """多抽几条路径；另加只从前半段、只从后半段抽的两组"""

    def __init__(s, rng, D, h=H, rp=RP):
        super().__init__(rng, D, h)
        T = D.n - 1 - D.start
        mid = D.idx['2016-12-30'] - D.start
        n = h // BLOCK
        cut = lambda a: np.concatenate([x + np.arange(BLOCK) for x in a]).astype(np.int64)
        s.full = np.array([np.concatenate([(a + np.arange(BLOCK)) % T for a in rng.integers(0, T, n)]) for _ in range(rp)]).astype(np.int64)
        s.one = np.array([cut(rng.integers(0, mid - BLOCK, n)) for _ in range(rp // 2)])
        s.two = np.array([cut(rng.integers(mid, T - BLOCK, n)) for _ in range(rp // 2)])


@nb.njit(cache=True)
def _paths(r, I):
    o = np.empty((len(I), 2), np.float32)
    for k in range(len(I)):
        v = pk = 1.0
        dd = 0.0
        for i in I[k]:
            v *= 1 + r[i]
            pk = max(pk, v)
            dd = min(dd, v / pk - 1)
        o[k, 0] = v ** (252 / I.shape[1]) - 1
        o[k, 1] = dd
    return o


def outcome(r, W, y):
    """→ [历史年化、回撤、夏普] + 全程、前半、后半各组路径的（年化、回撤）"""
    v, dd = _path(r, np.arange(len(r)))
    head = [v ** (1 / y) - 1, dd, r.mean() / r.std(ddof=1) * 252**0.5]
    return np.concatenate([head, _paths(r, W.full).ravel(), _paths(r, W.one).ravel(), _paths(r, W.two).ravel()]).astype(np.float32)


def closes(k, D):
    i = pd.DatetimeIndex(D.dates)
    s = pd.read_csv(f'{ROB}/dl/yahoo/{k}.csv', index_col=0, parse_dates=True).adj
    return s[s.index <= i[-1]], i


FUNDS = 'RYMFX AQMIX WTMF ABYIX PQTIX DBMF KMLM CTA'.split()  # 管理期货：当时已经存在的取平均
LEV = dict(UGL=('GLD', 2), TYD=('IEF', 3))  # 上市前用 倍数 × 标的 − 融资 − 年费 1% 合成


def asset(D, k):
    """→ 日超额收益（相对 BIL）、判断趋势用的价格、打折时按哪条序列的平均超额打"""
    rb = np.nan_to_num(D.rb)
    p, i = None, pd.DatetimeIndex(D.dates)
    raw = lambda c: closes(c, D)[0].reindex(i).ffill(limit=5).pct_change(fill_method=None).values
    if k == 'MF':
        x = np.array([raw(c) for c in FUNDS])
        n = np.isfinite(x).sum(0)
        e = np.where(n > 0, np.nansum(x, 0) / np.maximum(n, 1) - rb, 0)
        return e, pd.Series(np.cumprod(1 + e + rb), i), e
    x = raw(k)
    if k in LEV:
        b, m = LEV[k]
        h = np.nan_to_num(raw(b) - rb)
        return np.where(np.isfinite(x), x - rb, m * h - 0.01 / 252), closes(b, D)[0], m * h
    e = np.where(np.isfinite(x), x - rb, 0)
    return e, closes(k, D)[0], e


def sleeve(D, parts, rule='静态', keep=1.0):
    """闲钱的超额日收益（相对 BIL）与换手。parts = {代码: 份额}；rule = 静态 / MA200 / MOM252，信号日收盘判断、次日收盘成交。
    keep = 历史平均超额保留几成（1 = 照旧，0.5 = 打对折，0 = 没有超额，只剩波动和相关性）"""
    rb = np.nan_to_num(D.rb)
    i = pd.DatetimeIndex(D.dates)
    o, w0 = np.zeros(D.n), np.zeros((D.n, len(parts)))
    for a, (k, w) in enumerate(parts.items()):
        e, p, h = asset(D, k)
        n = int(rule[2:]) if rule.startswith('MA') else int(rule[3:]) if rule.startswith('MOM') else 0
        f = p * 0 + 1.0
        if rule.startswith('MA'):
            f = (p > p.rolling(n).mean()).astype(float)
        elif rule.startswith('MOM'):
            cash = pd.Series(np.cumprod(1 + rb), i).reindex(p.index).ffill().bfill()
            f = (p / p.shift(n) > cash / cash.shift(n)).astype(float)
        f[: max(n - 1, 0)] = 0
        f = f.reindex(i).ffill(limit=5).fillna(0).values
        f = np.r_[0, 0, f[:-2]]  # t 收盘的信号，t+1 收盘成交，t+2 起有收益
        s = D.start + 1
        g = f * e
        on = f[s:] > 0
        g[s:] -= (1 - keep) * (h[s:][on].mean() if on.any() else 0) * on
        o += w * g
        w0[:, a] = w * f
    turn = np.abs(np.diff(w0, axis=0, prepend=w0[:1])).sum(1)
    return o, turn


def overlay(nav, cash, sl, D):
    """把 BIL 换成 sl（超额收益, 换手）。cash = 收盘后 BIL 占比，管第二天"""
    r = nav[1:] / nav[:-1] - 1
    if sl is None:
        return r
    x, tn = sl[0][D.start + 1 :], sl[1][D.start + 1 :]
    c = np.maximum(cash, 0)
    cost = SLEEVE_COST * (np.abs(np.diff(c)) + c[:-1] * tn)
    return r + c[:-1] * x - cost


def tails(X, v, w, line=-0.5, seg='full'):
    a, b = SEG[seg]
    return float((X[:, v, w, a + 1 : b : 2] < line).mean())


def meds(X, v, w, seg='full', q=0.5):
    a, b = SEG[seg]
    return float(np.quantile(X[:, v, w, a:b:2], q))


SEG = dict(full=(3, 3 + 2 * RP), one=(3 + 2 * RP, 3 + 3 * RP), two=(3 + 3 * RP, 3 + 4 * RP))
FW = [1, 2, 3, 4]


def sc(X, v, line=-0.5, seg='full', bad=FW):
    """½ 都还灵 + ½ 失灵情形平均 → 破 line 的概率、五年年化中位"""
    a = lambda f: 0.5 * f(0) + 0.5 * float(np.mean([f(w) for w in bad]))
    return a(lambda w: tails(X, v, w, line, seg)), a(lambda w: meds(X, v, w, seg))


def same_risk(X, rows, q, line=-0.5, seg='full', bad=FW):
    """rows = 「16 套平均 × 刻度 GA」所在的行；同样破线概率 q 时它的年化与系数"""
    c = np.array([sc(X, v, line, seg, bad) for v in rows])
    P = np.maximum.accumulate(c[:, 0]) + np.arange(len(c)) * 1e-9
    return float(np.interp(q, P, c[:, 1])), float(np.interp(q, P, GA))
