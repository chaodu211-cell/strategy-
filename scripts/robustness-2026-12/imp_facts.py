"""写结论用的数字，全部用真实持仓逐日重放（imp_exact），历史原样：
各档系数的成绩、加摩擦、逐年、闲钱里黄金和国债的占比与贡献、最新目标。"""

from imp_exact import *
from imp_main import BASKET, F5
from paths import REPO

y = g['y']
i0 = D.start
dd = pd.DatetimeIndex(D.dates[i0 + 1 :])
yr = dd.year.values
X, ent = Mix(E).target(sleeves('P'))
s2 = BASKET['s2']
nr = lambda v: v[1:] / v[:-1] - 1


def st(v):
    r = nr(v)
    pk = np.maximum.accumulate(v)
    under = v < pk - 1e-12
    run = best = 0
    for u in under:
        run = run + 1 if u else 0
        best = max(best, run)
    return dict(cagr=v[-1] ** (1 / y) - 1, mdd=float((v / pk - 1).min()), sharpe=float(r.mean() / r.std(ddof=1) * 252**0.5), worst=float(r.min()), under=best)


fm = lambda m: f"{m['cagr']:.1%} / {m['mdd']:.1%} / {m['sharpe']:.2f}"
R = {}
b_ = sleeves('base')
R['Exeter'] = Mix(E).run(b_, 1)[0]
fr = dict(delay=1, cmult=2.0, rate=g['rate'])
FR = {'Exeter': Mix(E).run(b_, 1, delay=1, cost_mult=2.0, rate=g['rate'])[0]}
T_ = {}
for f in F5:
    for n, (p, u) in (('BIL', ({}, '静态')), ('s2', s2), ('s1', BASKET['s1'])):
        z = replay(D, X, ent, f, p, u)
        R[f'{n} ×{f}'], T_[f'{n} ×{f}'] = z[0], z
        FR[f'{n} ×{f}'] = replay(D, X, ent, f, p, u, **fr)[0]
print('组合 | 历史原样：年化 / 回撤 / 夏普 | 晚一天、成本翻倍、更高利率 | 最差一天 | 最长多少个交易日没创新高 | 每年下单天数、换手')
for n, v in R.items():
    m, q = st(v), st(FR[n])
    z = T_.get(n)
    print(f"{n:12s} | {fm(m)} | {fm(q)} | {m['worst']:.1%} | {m['under']} | " + (f'{z[1].sum()/y:.0f} {z[2].sum()/y:.1f}' if z else ''))
print('=== 逐年')
cols = ['Exeter', 'BIL ×0.75', 's2 ×0.75', 'BIL ×0.85', 's2 ×0.85', 's2 ×0.95', 's2 ×1.0']
Y = {c: {int(a): float(np.prod(1 + nr(R[c])[yr == a]) - 1) for a in np.unique(yr)} for c in cols}
print('年份 ' + ' | '.join(cols))
for a in np.unique(yr):
    print(a, ' '.join(f'{Y[c][a]:+8.0%}' for c in cols))
print('=== 闲钱（×0.75 与 ×0.85）')
O = dict(years=Y, stats={n: st(v) for n, v in R.items()}, friction={n: st(v) for n, v in FR.items()})
for f in (0.75, 0.85):
    nav, did, turn, hold, W_ = T_[f's2 ×{f}']
    m = D.ret.shape[1]
    gold, bond, bil = hold[:, m], hold[:, m + 1], hold[:, D.b]
    _, _, on = panel(D, *s2)
    on = on[D.start - 1 : D.sig_end + 1]
    print(f'×{f}：平均持有 黄金 {gold.mean():.0%}、国债 {bond.mean():.0%}、BIL {np.maximum(bil, 0).mean():.0%}；借钱的日子 {(bil < -1e-9).mean():.1%}，最多借 {-min(bil.min(), 0):.0%}；'
          f'黄金在 200 日线上方 {on[:, 0].mean():.0%} 的日子，国债 {on[:, 1].mean():.0%}；每年进出 {np.abs(np.diff(on[:, 0])).sum()/y:.1f} 次、{np.abs(np.diff(on[:, 1])).sum()/y:.1f} 次')  # fmt: skip
    print('   目标最高：TQQQ/SOXL 合计 %.0f%%' % (100 * W_[D.start - 1 : D.sig_end + 1][:, [k for k in range(m) if k != D.b]].sum(1).max()))
nm = [s['symbol'] for s in json.load(open(REPO + '/public/custom-inputs.json'))['symbols']]
print('=== 最新信号日', D.dates[D.sig_end], '，16 套平均', round(float(X[D.sig_end].sum()), 3), '倍')
for f in F5:
    w = T_[f's2 ×{f}'][4][D.sig_end]
    lab = nm + list(s2[0])
    print(f'  ×{f}: ' + '，'.join(f'{lab[k]} {w[k]:.1%}' for k in np.argsort(-np.abs(w)) if abs(w[k]) > 1e-9))
    O.setdefault('now', {})[str(f)] = {lab[k]: float(w[k]) for k in range(len(w)) if abs(w[k]) > 1e-9}
for k in s2[0]:
    p = asset(D, k)[1]
    a = p.rolling(200).mean()
    print(f'  {k} 收盘比 200 日线高 {p.iloc[-1] / a.iloc[-1] - 1:+.1%}（{p.index[-1].date()}）')
json.dump(O, open(W + '/imp_facts.json', 'w'), ensure_ascii=False, default=float)
