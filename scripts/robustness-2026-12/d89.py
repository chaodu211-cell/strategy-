"""D8 与简单策略比；D9 尾部：4 倍仓位遇到最坏的日子。"""

from paths import ROB
import sys
from core import *
import pandas as pd

D = Data()
E = Engine(D)
b = E.run(full=True)
J = D.sym.index
dt = D.dates[D.start :]
mid = int(np.searchsorted(dt, np.datetime64('2016-12-30')))


def hs(n):
    r = n[1:] / n[:-1] - 1
    g = lambda x: x.mean() / x.std(ddof=1) * 252**0.5
    return '%.2f/%.2f' % (g(r[:mid]), g(r[mid:]))


OUT = {}


def show(n, nav, turn=None):
    m = stats(nav, dt)
    r = nav[1:] / nav[:-1] - 1
    OUT[n] = {k: float(v) for k, v in m.items()}
    print(
        f"{n:34s} 年化{m['cagr']*100:6.1f}% 波动{m['vol']*100:4.0f}% 回撤{m['mdd']*100:6.1f}% 夏普{m['sharpe']:.3f} 前/后半 {hs(nav)} 最差单日{r.min()*100:.1f}% Calmar {m['cagr']/-m['mdd']:.2f}"
    )


def hold(w):
    r = np.nan_to_num(w)
    return np.cumprod(1 + np.r_[0, r[D.start + 1 :]])


tq = np.where((D.trad >> J('TQQQ')) & 1, D.ret[:, J('TQQQ')], D.ret[:, J('SYN_TQQQ')])
tq = np.where(np.isfinite(tq), tq, D.ret[:, J('SYN_TQQQ')])
show('Exeter', b['nav'])
show('QQQ 持有', hold(D.rq))
show('SOXX 持有', hold(D.rx))
show('TQQQ 持有（2010 前合成）', hold(tq))
show('半 QQQ 半 SOXX（日再平衡）', hold((D.rq + D.rx) / 2))


def rule(on, r_on, r_off=D.rb, cost=0.0005):
    on = on.astype(float)
    p = np.r_[0, 0, on[:-2]]  # t 日收盘定，t+1 日收盘成交，t+2 日起生效
    r = p * np.nan_to_num(r_on) + (1 - p) * np.nan_to_num(r_off) - cost * np.abs(np.diff(np.r_[p[0], p]))
    return hold(r)


S = pd.Series(D.PQ)
for k in (100, 150, 200, 250):
    show(f'TQQQ + QQQ {k} 日线（上持有下现金）', rule((S > S.rolling(k).mean()).values, tq))
vol = pd.Series(np.nan_to_num(D.rq)).rolling(20).std().values * 252**0.5
for t in (0.25, 0.35, 0.45):
    w = np.clip(t / np.where(vol > 0, vol, np.nan), 0, 3)
    w = np.nan_to_num(w)
    p = np.r_[0, 0, w[:-2]] / 3
    r = p * np.nan_to_num(tq) + (1 - p) * np.nan_to_num(D.rb) - 0.0005 * np.abs(np.diff(np.r_[p[0], p]))
    show(f'QQQ 波动目标 {t:.0%}（≤3倍）', hold(r))
w200 = (S > S.rolling(200).mean()).values
w = np.clip(0.35 / np.where(vol > 0, vol, np.nan), 0, 3) * w200
w = np.nan_to_num(w)
p = np.r_[0, 0, w[:-2]] / 3
show(
    '波动目标35% + 200日线',
    hold(p * np.nan_to_num(tq) + (1 - p) * np.nan_to_num(D.rb) - 0.0005 * np.abs(np.diff(np.r_[p[0], p]))),
)
OFF = dict(
    on_red=0,
    on_red_ad=0,
    on_blue=0,
    on_yellow=0,
    on_top=0,
    on_stress=0,
    on_above=0,
    on_tri=0,
    on_gfsi=0,
    on_cap=0,
    on_rz=0,
)
show('Exeter 只留熊市闸门+动量轮动', E.run(OFF, full=True)['nav'])
show('Exeter 只留熊市闸门', E.run(dict(OFF, on_mom=0), full=True)['nav'])
show('Exeter 不融资（≤3倍）', E.run(dict(max_weight=1.0), full=True)['nav'])
# 同等波动/同等回撤下的比较：把 Exeter 降杠杆到 QQQ 的回撤
r = b['nav'][1:] / b['nav'][:-1] - 1
rb = D.rb[D.start + 1 :]
for k in (0.25, 0.5, 0.75):
    show(f'{k:.0%} Exeter + {1-k:.0%} 现金（日再平衡）', np.cumprod(1 + np.r_[0, k * r + (1 - k) * rb]))
rq = D.rq[D.start + 1 :]
X = np.c_[np.ones(len(r)), rq - rb]
be = np.linalg.lstsq(X, r - rb, rcond=None)[0]
res = (r - rb) - X @ be
se = np.sqrt(res @ res / (len(r) - 2) * np.linalg.inv(X.T @ X)[0, 0])
print(
    '对 QQQ 回归：beta %.2f 年化 alpha %.1f%% t=%.1f 相关 %.2f'
    % (be[1], be[0] * 25200, be[0] / se, np.corrcoef(r, rq)[0, 1])
)
print('=== D9 尾部')
g = b['hold'][:, 0]
w = b['win'][D.start :]
print(
    '毛敞口>3.05 的天数 %d（%.1f%%），最高 %.2f 倍；其中持 SOXX 类 %d 天'
    % ((g > 3.05).sum(), 100 * (g > 3.05).mean(), g.max(), ((g > 3.05) & (b['sel'][D.start :] == 1)).sum())
)
o = np.argsort(r)[:12]
print('最差 12 天：')
[
    print(
        '  ',
        dt[i + 1],
        f'{r[i]*100:.1f}%',
        '敞口%.2f' % g[i],
        'SOXX' if b['sel'][D.start + i] == 1 else 'QQQ',
        '规则',
        int(w[i]),
    )
    for i in o
]
print('4 倍敞口的日子里，标的最差单日：', end='')
u = np.where(b['sel'][D.start : -1] == 1, D.rx[D.start + 1 :], D.rq[D.start + 1 :])
m4 = g[:-1] > 3.5
i = np.argsort(np.where(m4, u, 9))[:5]
print([(str(dt[k + 1]), f'{u[k]*100:.1f}%', f'组合{r[k]*100:.1f}%') for k in i])
Y = ROB + '/dl/yahoo/'
for nm, k in (('NDX 1985 起', 'NDX'), ('SOX 1994 起', 'SOX'), ('IXIC 1971 起', 'IXIC'), ('SPX 1927 起', 'SPX')):
    s = pd.read_csv(Y + k + '.csv', index_col=0, parse_dates=True).close
    c = s.pct_change().dropna().nsmallest(3)
    lo = (1 + pd.concat([s.pct_change().shift(-j) for j in range(5)], axis=1)).prod(axis=1).nsmallest(1) - 1
    print(
        nm,
        '最大单日跌',
        [(str(d.date()), f'{x*100:.1f}%', f'4倍→{max(-100,4*x*100):.0f}%') for d, x in c.items()],
        '最差5日 %s %.1f%%' % (lo.index[0].date(), lo.iloc[0] * 100),
    )
json.dump(OUT, open(W + '/d8.json', 'w'), ensure_ascii=False)
