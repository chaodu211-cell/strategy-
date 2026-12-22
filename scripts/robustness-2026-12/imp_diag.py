"""摸底（improve-plan.md「写之前已经看过的」）：成交时点、资金占用、按状态拆开的上限、闲钱放什么。
都是历史原样、现行参数附近的 16 套，×0.75。闲钱的收益用近似算法：前一天收盘的 BIL 占比 × 超额收益。"""

from imp import *
from opt_now import BASE, D, E, SETS, U, f3, sleeves, stats

y = years(D)
i = pd.DatetimeIndex(D.dates)
rb = np.nan_to_num(D.rb)
A, Z = D.start - 1, D.sig_end

print('=== 成交时点：信号后第几个收盘成交（−1 = 当天收盘，现实做不到）')
P = sleeves('P')
for d in (-1, 0, 1, 2):
    nav, _, _, X = Mix(E).run(P, 1, band=0.1, scale=0.75, delay=d)
    print(f'  {d + 1} 天后：Exeter {f3(E.run(dict(delay=d)))} | 16 套 ×0.75 {f3(stats(nav, D.dates[D.start :]))}')
w = X[A : Z + 1].sum(1) / 3
print(f'=== 资金占用：平均 {w.mean():.1%}，完全空着的日子 {(w < 1e-9).mean():.0%}，用满的日子 {(w > 0.99).mean():.1%}')

print('=== 按状态拆开（16 套合在一起，忽略再平衡带）：占比 平均敞口 仓位后的夏普 占收益 占方差')
G = {}
for u in SETS:
    exp, win, _, sel, _, _ = E.targets(dict(BASE), U.signals(u, 63))
    t = np.arange(A, Z)
    t = t[t + 2 < D.n]
    x = np.where(D.tool[t, sel[t]] >= 0, exp[t], 0)
    r = np.nan_to_num(np.where(sel[t] == 1, D.rx[t + 2], D.rq[t + 2])) - rb[t + 2]
    nm = {7: '抄底 vix反转', 8: '抄底 GFSI', 2: '抄底 蓝点', 4: '信用减仓', 5: '信用减仓', 6: '信用减仓'}
    lab = np.array(['空仓' if b <= 1e-9 else nm.get(int(a), ('常态 SOXX' if s else '常态 QQQ') + ('，闸门全开' if b > 2.99 else '，闸门减仓')) for a, b, s in zip(win[t], x, sel[t])])
    for l in np.unique(lab):
        m = lab == l
        G.setdefault(l, []).append((m.sum(), (x[m] * r[m]).sum(), ((x[m] * r[m]) ** 2).sum(), x[m].sum(), r[m].sum()))
G = {l: np.sum(v, 0) for l, v in G.items()}
N, T1, T2 = (sum(v[k] for v in G.values()) for k in (0, 1, 2))
for l, v in sorted(G.items()):
    if l == '空仓':
        print(f'  {l:14s} {v[0]/N:4.0%}  这些天标的超额年化 {v[4]/v[0]*252:+.0%}')
    else:
        print(f'  {l:14s} {v[0]/N:4.0%} {v[3]/v[0]:5.2f} {v[1]/v[0]/(v[2]/v[0]-(v[1]/v[0])**2)**.5*252**.5:5.2f} {v[1]/T1:4.0%} {v[2]/T2:4.0%}')
top = sum(v[1] ** 2 / v[2] for l, v in G.items() if l != '空仓')
print(f'  现在的夏普 {T1/N*252/(T2/N*252)**.5:.2f}；事后给每种状态配最优系数，上限 {(top/N*252)**.5:.2f}')

X, ent = Mix(E).target(P)
v, cash, _ = nav3(np.nan_to_num(D.ret), np.nan_to_num(D.cost, nan=0.002), D.days, D.tool, D.lev, D.b, X * 0.75, ent, D.start, D.n - 1, D.sig_end, 0.1, 1.0, np.full(D.n, 0.05), 0)
r0, idle, s0, mid = v[1:] / v[:-1] - 1, np.maximum(cash[:-1], 0), D.start + 1, D.idx['2016-12-30'] - D.start


def show(n, x, since=0):
    o = idle * x[s0:]
    q = np.cumprod(1 + r0 + o)
    m = o[since:]
    sh = lambda a: a.mean() / a.std() * 252**0.5
    print(f'  {n:34s} {m.mean()*252:+6.2%} {sh(m):5.2f} {np.corrcoef(m, r0[since:])[0, 1]:5.2f} | {q[-1]**(1/y)-1:.1%} / {(q/np.maximum.accumulate(np.r_[1, q])[1:]-1).min():.1%} / {sh(r0+o):.2f} | {o[:mid].mean()*252:+6.2%} {o[mid:].mean()*252:+6.2%}')


print('=== 闲钱放什么：闲置加权超额（年，占净资产） 夏普 与 River 相关 | 加进去以后 年化 / 回撤 / 夏普 | 前半 后半')
for k in 'SHY IEF TLT LQD TIP GLD UUP DBC XLP XLU SPY'.split():
    show(k, asset(D, k)[0])
half = {'GLD': 0.5, 'IEF': 0.5}
for n, p in (('GLD½ IEF½', half), ('GLD½ TLT½', {'GLD': 0.5, 'TLT': 0.5}), ('GLD⅓ IEF⅔', {'GLD': 1 / 3, 'IEF': 2 / 3}), ('GLD IEF UUP 各⅓', {'GLD': 1 / 3, 'IEF': 1 / 3, 'UUP': 1 / 3})):
    for rule in ('静态', 'MA150', 'MA200', 'MA250', 'MOM252'):
        show(f'{n} {rule}', sleeve(D, p, rule)[0])


def rotate(pool, k, lb=252):
    """每月底选过去 12 个月涨得最多的 k 个，涨幅要强过 BIL，次日收盘换"""
    Q = pd.DataFrame({a: closes(a, D)[0].reindex(i).ffill(limit=5) for a in pool})
    B = pd.Series(np.cumprod(1 + rb), i)
    m = (Q / Q.shift(lb)).sub(B / B.shift(lb), axis=0).values
    e = np.array([asset(D, a)[0] for a in pool]).T
    W_, cur = np.zeros_like(e), np.zeros(len(pool))
    for t in range(1, D.n):
        if D.mstart[t]:
            s = np.where(np.isfinite(m[t - 1]), m[t - 1], -9)
            cur = np.zeros(len(pool))
            cur[[q for q in np.argsort(-s)[:k] if s[q] > 0]] = 1 / k
        W_[t] = cur
    return (np.r_[np.zeros((1, len(pool))), W_[:-1]] * e).sum(1)


for pool, k in ((('GLD', 'IEF'), 1), (('GLD', 'IEF', 'TLT', 'UUP'), 1), (('GLD', 'IEF', 'TLT', 'UUP'), 2), (('GLD', 'IEF', 'TLT', 'UUP', 'DBC'), 2)):
    show(f'动量选 {k}：' + ' '.join(pool), rotate(pool, k))
print('=== 管理期货基金：前两列从各自上市起算')
for k in FUNDS + ['BTAL']:
    p = closes(k, D)[0]
    show(f'{k}（{p.index[0].date()} 起）', asset(D, k)[0], max(0, int(np.searchsorted(D.dates, np.datetime64(p.index[0]))) - s0))
