"""1996–2006 年（规则没看过）：只靠价格的改法，和「现行直接缩仓到同样回撤」比；闲钱换成国债基金和黄金期货。
没有红点和抄底信号，信用规则用 Baa−10Y，和 opt_old 相同。黄金期货只有 2000-08 以后的数据。"""

from opt_old import *


def series(k):
    return pd.read_csv(Y + f'yahoo/{k}.csv', index_col=0, parse_dates=True).adj


def excess(k, rule, m=1):
    s = series(k)
    x = s.reindex(D.i).ffill(limit=5).pct_change(fill_method=None).fillna(0).values
    f = np.ones(D.n)
    if rule:
        f = (s > s.rolling(200).mean()).astype(float).reindex(D.i).ffill(limit=5).fillna(0).values
        f = np.r_[0, 0, f[:-2]]
    return f * np.where(x != 0, m * (x - np.nan_to_num(D.rb)) - (0.01 / 252 if m > 1 else 0), 0)  # m 倍产品：再扣年费 1%


BOND, GOLD = 'VFITX', 'GOLDF'
CH = {
    '现行': {}, '常态波动封顶': dict(on_cap=1, cap_mode=3), '常态波动封顶 40%': dict(on_cap=1, cap_mode=3, cap_budget=0.4), '常态波动封顶 60%': dict(on_cap=1, cap_mode=3, cap_budget=0.6),
    '常态 2.5 倍': dict(base_exp=2.5), '常态 2 倍': dict(base_exp=2.0), '不轮动': dict(on_mom=0), '去掉走弱确认': dict(on_weak=0), '去掉长债过滤': dict(on_bond=0), '去掉熊市闸门': dict(on_gate=0),
}  # fmt: skip

if __name__ == '__main__':
    for t0, t1 in (('1996-01-02', '2006-12-29'), ('2000-01-03', '2002-12-31')):
        r0, y, rb = run(one(), t0, t1)
        cut = [stat(f * r0 + (1 - f) * rb, y) for f in FS]
        print(f'=== {t0} ~ {t1}')
        for n, p in CH.items():
            g, dd, sh = stat(run([(p, S0, 1.0)], t0, t1)[0], y)
            q = np.array([-x[1] for x in cut])
            same = float(np.interp(-dd, q, [x[0] for x in cut])) if -dd <= q[-1] else float('nan')
            print(f'{n:14s} 年化{g*100:6.1f}% 回撤{dd*100:6.1f}% 夏普{sh:.2f}；现行减仓到同样回撤的年化 {same*100:5.1f}%，差 {(g-same)*100:+.1f}')
        a, b = int(np.searchsorted(D.dates, np.datetime64(t0))), int(np.searchsorted(D.dates, np.datetime64(t1), 'right')) - 1
        exp = E.targets(dict(BASE, **OFF), S0)[0]
        for f in (1.0, 0.85, 0.75):
            r = f * r0 + (1 - f) * rb
            idle = np.clip(1 - f * exp[np.maximum(np.arange(a + 1, b + 1) - 2, 0)] / 3, 0, 1)
            print(f'现行 ×{f} 闲钱放国库券：' + '%.1f%% / %.1f%% / %.2f' % tuple(u * v for u, v in zip(stat(r, y), (100, 100, 1))) + f'，平均闲置 {idle.mean():.0%}')
            for nm, rule, mb, mg in (('s1 一半中期国债一半黄金', 0, 1, 1), ('s2 跌破 200 日线就退出', 1, 1, 1), ('s3 三倍国债 + 两倍黄金，跌破 200 日线就退出', 1, 3, 2)):
                z = r + idle * 0.5 * (excess(BOND, rule, mb) + excess(GOLD, rule, mg))[a + 1 : b + 1]
                print(f'    {nm}：' + '%.1f%% / %.1f%% / %.2f' % tuple(u * v for u, v in zip(stat(z, y), (100, 100, 1))))
