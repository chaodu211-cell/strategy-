"""候选里只靠价格的几条放到 1996–2006 年（规则没看过）：信用规则用 Baa−10Y，没有红点和抄底。与直接减仓比。"""

from c8_long import *
from opt import FS, _path, _nav2

D = Old(ndx, sox, '1994-05-04', '2006-12-29')
D.credit(baa, nas)
E = Engine(D)
S0 = dict(D.S)


def credit(**k):
    cr = C.Credit(baa, nas)
    return dict(S0, **cr.to_panel(D, dict(C.U0, ccc_lag=1, **k)))


def run(sleeves, t0, t1, smooth=1):
    a = int(np.searchsorted(D.dates, np.datetime64(t0)))
    b = int(np.searchsorted(D.dates, np.datetime64(t1), 'right')) - 1
    X = np.zeros((D.n, 2))
    for p, S, w in sleeves:
        exp, _, _, sel, _, _ = E.targets(dict(BASE, **OFF, **p) if 'on_cap' not in p else dict(BASE, **dict(OFF, **p)), S)
        X[:, 0] += w * exp * (sel == 0)
        X[:, 1] += w * exp * (sel == 1)
    X = sum(np.r_[np.repeat(X[:1], k, 0), X[: len(X) - k]] for k in range(smooth)) / smooth
    nav = _nav2(
        D.ret, D.cost, D.days, D.tool, D.lev, D.b, X, np.zeros(D.n, bool), a, b, D.sig_end, 0.25, 1.0, np.full(D.n, 0.05), 0
    )[0]
    y = (D.dates[b] - D.dates[a]).astype(int) / 365.25
    r = nav[1:] / nav[:-1] - 1
    return r, y, np.nan_to_num(D.rb[a + 1 : b + 1])


def stat(r, y):
    v, dd = _path(r, np.arange(len(r)))
    return v ** (1 / y) - 1, dd, r.mean() / r.std(ddof=1) * 252**0.5


one = lambda S=S0, **k: [(k, S, 1.0)]
cap = lambda m, b=0.5: one(on_cap=1, cap_mode=m, cap_budget=b)
rot = lambda w: [({}, S0, w), (dict(on_mom=0), S0, 1 - w)]
V = {
    '现行': (one(), 1),
    'a3 全部多头随时封顶': (cap(2), 1),
    'a3 封顶 40%': (cap(2, 0.4), 1),
    'a3 封顶 60%': (cap(2, 0.6), 1),
    'a4 回撤闸': (one(dd_gate=1), 1),
    'a4 15% 触发': (one(dd_gate=1, dd_trig=0.15), 1),
    'a4 25% 触发': (one(dd_gate=1, dd_trig=0.25), 1),
    'b3 轮动减半': (rot(0.5), 1),
    'b3 轮动 1/4': (rot(0.25), 1),
    'b3 轮动 3/4': (rot(0.75), 1),
    'b4 压力线取平均': ([({}, credit(ccc_pct=k), 0.2) for k in (90, 93, 95, 97, 99)], 1),
    'b5 均线取平均': ([({}, credit(ccc_mascale=k), 1 / 3) for k in (0.8, 1, 1.2)], 1),
    'c1 分两天': (one(), 2),
}
O = {}
if __name__ == '__main__':
    for t0, t1 in (('1996-01-02', '2006-12-29'), ('2000-01-03', '2002-12-31')):
        r0, y, rb = run(*V['现行'][:1], t0, t1)
        cut = [stat(f * r0 + (1 - f) * rb, y) for f in FS]
        print(f'=== {t0} ~ {t1}')
        for n, (sl, sm) in V.items():
            g, dd, sh = stat(run(sl, t0, t1, sm)[0], y)
            q = np.array([-x[1] for x in cut])
            same = float(np.interp(-dd, q, [x[0] for x in cut])) if -dd <= q[-1] else float('nan')
            O[f'{n}|{t0[:4]}'] = [float(x) for x in (g, dd, sh, same)]
            print(f'{n:16s} 年化{g*100:6.1f}% 回撤{dd*100:6.1f}% 夏普{sh:.2f}；现行减仓到同样回撤的年化 {same*100:5.1f}%，差 {(g-same)*100:+.1f}')
        for f in (0.9, 0.8, 0.75, 0.6, 0.5, 0.4):
            z = stat(f * r0 + (1 - f) * rb, y)
            O[f'×{f}|{t0[:4]}'] = [float(v) for v in z]
            print(f'现行 ×{f:<11} 年化{z[0]*100:6.1f}% 回撤{z[1]*100:6.1f}% 夏普{z[2]:.2f}')
    json.dump(O, open(W + '/opt_old.json', 'w'), ensure_ascii=False)
