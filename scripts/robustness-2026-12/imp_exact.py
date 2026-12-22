"""用真实持仓逐日重放：TQQQ/SOXL、闲钱里的每只 ETF、BIL 分开记账，带再平衡带和成本，不做近似。
规则和 River 一样：任何一只的占比与目标差超过 10 个百分点、该有而没有或该清而没清、有一套新进入抄底，就在次日收盘一次调到位。"""

from opt_now import *
from imp import asset, closes, nav3, overlay, sleeve


@nb.njit(cache=True)
def exact(ret, cost, days, w0, W, ent, bil, start, end, sig_end, band, cmult, rate, delay):
    """W[t] = t 日收盘后算出的目标（每只的占比，BIL 可为负）→ 净值、每天是否下单、换手、各只收盘占比"""
    m = ret.shape[1]
    L = end - start + 1
    nav, did, turn, hold = np.ones(L), np.zeros(L), np.zeros(L), np.zeros((L, m))
    h = w0.copy()
    hold[0] = h
    for t in range(start + 1, end + 1):
        i = min(t - 1 - delay, sig_end)
        for k in range(m):
            if k == bil and h[k] < 0:
                h[k] *= 1 + rate[t] * days[t] / 365
            elif h[k] != 0:
                h[k] *= 1 + ret[t, k]
        N = h.sum()
        mx = tot = 0.0
        diff = False
        for k in range(m):
            b = h[k] / N
            d = abs(W[i, k] - b)
            mx = max(mx, d)
            tot += d
            if (W[i, k] > 1e-9) != (b > 1e-9):
                diff = True
        p = min(max(0, t - 2 - delay), sig_end)
        if (ent[i] and i != p and mx > 1e-9) or mx > band + 1e-12 or diff:
            c = 0.0
            for k in range(m):
                d = abs(W[i, k] - h[k] / N)
                if not (k == bil and (h[bil] < 0 or W[i, bil] < 0)):
                    c += d * cost[t, k]
            N *= 1 - c * cmult
            h[:] = W[i] * N
            did[t - start] = 1
            turn[t - start] = tot / 2
        nav[t - start] = N
        hold[t - start] = h / N
    return nav, did, turn, hold


def panel(D, parts, rule):
    """在站点面板后面接上闲钱用的 ETF → 收益、成本、每只每天该不该持有"""
    rb = np.nan_to_num(D.rb)
    e = [asset(D, k) for k in parts]
    ret = np.c_[np.nan_to_num(D.ret), np.array([x[0] + rb for x in e]).T]
    cost = np.c_[np.nan_to_num(D.cost, nan=0.002), np.full((D.n, len(parts)), 0.0003)]
    on = np.ones((D.n, len(parts)))
    if rule.startswith('MA'):
        n = int(rule[2:])
        i = pd.DatetimeIndex(D.dates)
        for a, (_, p, _) in enumerate(e):
            f = (p > p.rolling(n).mean()).astype(float)
            f[: n - 1] = 0
            on[:, a] = f.reindex(i).ffill(limit=5).fillna(0).values
    return ret, cost, on


def weights(D, X, f, parts, on):
    """目标敞口 X（两边，满仓口径）× f，加上闲钱 → 每只的目标占比"""
    m = D.ret.shape[1]
    W = np.zeros((D.n, m + len(parts)))
    t = np.arange(D.n)
    for a in (0, 1):
        j = D.tool[:, a]
        ok = j >= 0
        W[t[ok], j[ok]] += f * X[ok, a] / D.lev[j[ok]]
    idle = 1 - W.sum(1)
    for a, s in enumerate(parts.values()):
        W[:, m + a] = np.maximum(idle, 0) * s * on[:, a]
    W[:, D.b] += 1 - W.sum(1)
    return W


def replay(D, X, ent, f, parts={}, rule='静态', band=0.10, cmult=1.0, delay=0, rate=None):
    ret, cost, on = panel(D, parts, rule) if parts else (np.nan_to_num(D.ret), np.nan_to_num(D.cost, nan=0.002), np.ones((D.n, 0)))
    W_ = weights(D, X, f, parts, on)
    rt = np.full(D.n, 0.05) if rate is None else rate
    return exact(ret, cost, D.days, W_[min(D.start - 1 - delay, D.sig_end)], W_, ent, D.b, D.start, D.n - 1, D.sig_end, band, cmult, rt, delay) + (W_,)


if __name__ == '__main__':
    X, ent = Mix(E).target(sleeves('P'))
    y = g['y']
    yr = D.dates[D.start + 1 :].astype('datetime64[Y]').astype(int) + 1970
    f3 = lambda v: '%.1f%% / %.1f%% / %.3f' % tuple(a * b for a, b in zip([stats(v, D.dates[D.start :])[k] for k in ('cagr', 'mdd', 'sharpe')], (100, 100, 1)))
    # 对数：闲钱放 BIL 时应与现有引擎一致
    for f in (0.75, 1.0):
        a = replay(D, X, ent, f)[0]
        b = nav3(np.nan_to_num(D.ret), np.nan_to_num(D.cost, nan=0.002), D.days, D.tool, D.lev, D.b, X * f, ent, D.start, D.n - 1, D.sig_end, 0.1, 1.0, np.full(D.n, 0.05), 0)[0]
        print(f'×{f} 闲钱放 BIL：逐只记账与现有引擎的净值最大相对差 {np.abs(a / b - 1).max():.1e}')
    from imp_main import BASKET, MAIN

    print('系数 闲钱 | 真实持仓：年化 / 回撤 / 夏普 | 近似算法 | 每年下单 换手 | 每年各只下单')
    for f in (1.0, 0.9, 0.85, 0.8, 0.75):
        for s in ['BIL'] + MAIN:
            parts, rule = BASKET[s] if s != 'BIL' else ({}, '静态')
            nav, did, turn, hold, W_ = replay(D, X, ent, f, parts, rule)
            v, cash, _ = nav3(np.nan_to_num(D.ret), np.nan_to_num(D.cost, nan=0.002), D.days, D.tool, D.lev, D.b, X * f, ent, D.start, D.n - 1, D.sig_end, 0.1, 1.0, np.full(D.n, 0.05), 0)
            r = overlay(v, cash, None if s == 'BIL' else sleeve(D, parts, rule), D)
            print(f'×{f:<4} {s:4s} | {f3(nav)} | {f3(np.cumprod(np.r_[1, 1 + r]))} | {did.sum()/y:.0f} 天 {turn.sum()/y:.1f} 倍')
