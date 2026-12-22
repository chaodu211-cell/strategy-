"""执行假设。开盘成交用 Yahoo 开盘价把每天拆成隔夜/日内两段。"""

from paths import ROB
import sys
from core import *
import core, pandas as pd

D = Data()
E = Engine(D)
b = E.run(full=True)
Y = ROB + '/dl/'
idx = pd.DatetimeIndex(D.dates)
s = lambda m: '年化%5.1f%% 回撤%5.1f%% 夏普%.3f' % (m['cagr'] * 100, m['mdd'] * 100, m['sharpe'])


def show(n, m):
    ds = b['sharpe'] - m['sharpe']
    print(f'{n:30s}', s(m), 'Δ夏普%+.3f' % -ds, '通过' if ds <= 0.15 and m['mdd'] >= -0.45 else '✗不过')


fr = (
    lambda k: pd.to_numeric(
        pd.read_csv(Y + 'fred/' + k + '.csv', index_col=0, parse_dates=True).iloc[:, 0], errors='coerce'
    )
    .dropna()
    .reindex(idx.union(pd.date_range('2004-01-01', '2026-12-21')), method='ffill')
    .reindex(idx)
    .values
)
show('基准', b)
for d in (1, 2, 3, 5, 10):
    show(f'再晚 {d} 天成交', E.run(dict(delay=d)))
for c in (0, 2, 3, 5, 10):
    show(f'交易成本 ×{c}', E.run(dict(cost_mult=c)))
dff = fr('DFF') / 100
for a in (0.015, 0.025, 0.04):
    show(f'融资=联邦基金+{a:.1%}', E.run(rate=dff + a))
show('融资固定 8%', E.run(dict(fin_rate=0.08)))
show('融资固定 12%', E.run(dict(fin_rate=0.12)))
show('不融资（≤3 倍）', E.run(dict(max_weight=1.0)))
rng = np.random.default_rng(20261222)
for q in (0.05, 0.10, 0.20, 0.30):
    X = [E.run(skip=rng.random(D.n) < q) for _ in range(200)]
    sh = np.array([x['sharpe'] for x in X])
    dd = np.array([x['mdd'] for x in X])
    cg = np.array([x['cagr'] for x in X])
    print(
        f'每天 {q:.0%} 概率没成交(顺延)       夏普中位 {np.median(sh):.3f} 5%~95% {np.quantile(sh,.05):.3f}~{np.quantile(sh,.95):.3f} 回撤中位 {np.median(dd):.1%} 最差 {dd.min():.1%} 年化中位 {np.median(cg):.1%}'
    )


# 开盘成交
def oc(k):
    y = pd.read_csv(Y + 'yahoo/' + k + '.csv', index_col=0, parse_dates=True)
    on = (y.open / y.close.shift(1) * (y.adj / y.adj.shift(1)) / (y.close / y.close.shift(1)) - 1).reindex(idx)
    return on.values


RON = np.zeros_like(D.ret)
qon, xon = oc('QQQ'), oc('SOXX')
for j, k in enumerate(D.sym):
    if k in ('SYN_TQQQ', 'SYN_SOXL', 'SYN_SQQQ'):
        RON[:, j] = 3 * (qon if D.und[j] == 'QQQ' else xon) * (1 if D.lev[j] > 0 else -1)
    elif k == 'BIL':
        RON[:, j] = 0
    else:
        RON[:, j] = oc(k)
RON = np.where(np.isfinite(RON) & (D.ret != 0), RON, 0)
RID = (1 + D.ret) / (1 + RON) - 1
bad = np.abs(RON) > 0.35
print('隔夜>35% 的个数', int(bad.sum()))
import numba as nb


@nb.njit(cache=True)
def nav_open(ron, rid, cost, days, tool, lev, bil, sel, exp, src, start, end, sig_end, band, cm, rate, extra):
    m = ron.shape[1]
    nav = np.empty(end - start + 1)
    h = np.zeros(m)
    w = np.zeros(m)
    d0 = min(start - 1, sig_end)
    j = tool[d0, sel[d0]]
    if j >= 0:
        h[j] = exp[d0] / lev[j]
    h[bil] += 1 - (h[j] if j >= 0 else 0)
    nav[0] = 1.0
    for t in range(start + 1, end + 1):
        i = min(t - 1, sig_end)
        if h[bil] < 0:
            h[bil] *= 1 + rate[t] * days[t] / 365
        for k in range(m):
            if k != bil or h[k] > 0:
                h[k] *= 1 + ron[t, k]
        N = h.sum()
        jt = tool[i, sel[i]]
        w[:] = 0
        wt = 0.0
        if jt >= 0:
            wt = exp[i] / lev[jt]
            w[jt] = wt
        w[bil] += 1 - wt
        mx = 0.0
        diff = False
        for k in range(m):
            b = h[k] / N
            mx = max(mx, abs(w[k] - b))
            if (w[k] > 1e-9) != (b > 1e-9):
                diff = True
        p = min(max(0, t - 2), sig_end)
        ent = src[i] >= 0 and src[i] != src[p] and mx > 1e-9
        if ent or mx > band + 1e-12 or diff:
            c = 0.0
            bb = h[bil] / N
            for k in range(m):
                d = abs(w[k] - h[k] / N)
                if d > 0 and not (k == bil and (bb < 0 or w[bil] < 0)):
                    c += d * (cost[t, k] + extra)
            N *= 1 - c * cm
            for k in range(m):
                h[k] = w[k] * N
        for k in range(m):
            if k != bil or h[k] > 0:
                h[k] *= 1 + rid[t, k]
        nav[t - start] = h.sum()
    return nav


for ex in (0, 0.0005, 0.001, 0.002):
    n = nav_open(
        RON,
        RID,
        np.nan_to_num(D.cost, nan=0.002),
        D.days,
        D.tool,
        D.lev,
        D.b,
        b['sel'],
        b['exp'],
        b['src'],
        D.start,
        D.n - 1,
        D.sig_end,
        0.25,
        1.0,
        np.full(D.n, 0.05),
        ex,
    )
    m = stats(n, D.dates[D.start :])
    show(f'次日开盘成交（额外滑点 {ex*1e4:.0f}bp）', m)
# 组合最坏情况
show('晚1天 + 成本×3 + DFF+2.5%', E.run(dict(delay=1, cost_mult=3), rate=dff + 0.025))
show('晚1天+成本×3+不融资', E.run(dict(delay=1, cost_mult=3, max_weight=1.0)))
