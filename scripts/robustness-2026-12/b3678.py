"""B3 vix反转、B6 盈利修正、B7 长债、B8 信用输入替换。每行：改了什么 → Exeter 的年化/回撤/夏普，分级按方案。"""

from paths import ROB, UP
import sys
from ups_credit import ser
from upstream import *
import ups_credit as C, vx, os, pickle, pandas as pd

D = Data()
E = Engine(D)
U = Up(D)
b = U.run(E, full=True)
Y = ROB + '/dl/'
OUT = {}


def gr(m):
    ds = b['sharpe'] - m['sharpe']
    dm = (b['mdd'] - m['mdd']) * 100
    return '脆弱' if ds > 0.25 or dm > 10 else '敏感' if ds > 0.10 or dm > 5 else '稳'


def show(t, n, m, x=''):
    OUT.setdefault(t, []).append((n, float(m['cagr']), float(m['mdd']), float(m['sharpe']), gr(m), str(x)))
    print(f"{n:34s} 年化{m['cagr']*100:5.1f}% 回撤{m['mdd']*100:6.1f}% 夏普{m['sharpe']:.3f} {gr(m)} {x}")


yh = lambda k, c='close': pd.read_csv(Y + f'yahoo/{k}.csv', index_col=0, parse_dates=True)[c].astype(float)
fr = lambda k: pd.to_numeric(
    pd.read_csv(Y + 'fred/' + k + '.csv', index_col=0, parse_dates=True).iloc[:, 0], errors='coerce'
).dropna()
show('base', '基准', b)
print('=== B3 vix反转：信号日')
S0 = U.signals()
ev = np.flatnonzero(S0['tri'][: D.sig_end + 1])
print('事件', [str(D.dates[i]) for i in ev])


def withtri(ix):
    S = dict(S0)
    z = np.zeros(D.n, bool)
    ix = np.array([i for i in ix if 0 <= i < D.n], int)
    z[ix] = True
    S['tri'] = z
    return E.run(S=S)


for d in (-5, -3, -1, 1, 2, 3, 5, 10, 20):
    show('B3', f'全部事件{"提前" if d<0 else "推后"}{abs(d)}天', withtri(ev + d))
rng = np.random.default_rng(20261222)
for k in (1, 2, 3, 6):
    X = np.array(
        [
            [m['sharpe'], m['mdd'], m['cagr']]
            for m in (withtri(np.delete(ev, rng.choice(len(ev), k, replace=False))) for _ in range(300))
        ]
    )
    print(
        f'随机删 {k} 次事件 ×300：夏普中位 {np.median(X[:,0]):.3f} 5% {np.quantile(X[:,0],.05):.3f} 最低 {X[:,0].min():.3f} 回撤最差 {X[:,1].min():.1%}'
    )
    OUT.setdefault('B3drop', []).append(
        (k, *map(float, (np.median(X[:, 0]), np.quantile(X[:, 0], 0.05), X[:, 0].min(), X[:, 1].min())))
    )
X = np.array(
    [[m['sharpe'], m['mdd'], m['cagr']] for m in (withtri(ev + rng.integers(-5, 6, len(ev))) for _ in range(500))]
)
print(
    f'每次事件各自随机错位 ±5 天 ×500：夏普中位 {np.median(X[:,0]):.3f} 5% {np.quantile(X[:,0],.05):.3f} 回撤最差 {X[:,1].min():.1%}'
)
print('--- 别的期限腿（同一规则：倒挂 → 期间出蓝点 → 连续3天回到正价差）')
pc = W + '/vx_curve.pkl'
if not os.path.exists(pc):
    vx.curve(U.bw.dates).to_pickle(pc)
cv = pd.read_pickle(pc)
base41 = U.s41


def legs(d, name):
    U.bw.set_s41(d)
    U.c.clear()
    S = U.signals()
    e = np.flatnonzero(S['tri'][: D.sig_end + 1])
    m = E.run(S=S)
    near = sum(1 for i in e if np.abs(ev - i).min() <= 5)
    show('B3legs', name, m, f'{len(e)}次，其中{near}次与原事件相差≤5天')


for a, c in ((4, 1), (2, 1), (3, 1), (5, 1), (6, 1), (7, 1), (3, 2), (4, 2), (5, 2), (7, 4)):
    x = (cv[a] - cv[c]).dropna()
    legs({k: float(v) for k, v in x.items()}, f'第{a}月−第{c}月')
v3, v1 = yh('VIX3M'), yh('VIX')
x = (v3 - v1).dropna()
legs({str(k.date()): float(v) for k, v in x.items()}, '现货 VIX3M−VIX')
U.bw.set_s41(base41)
U.c.clear()
print('=== B6 盈利修正零点')
n0 = len(U.rv.events(UB, D.rz))
for n, u in (
    ('不要求 x13<0（任何二阶导转正）', dict(rz_needneg=0)),
    ('晚1周', dict(rz_delay=1)),
    ('晚2周', dict(rz_delay=2)),
    ('晚4周', dict(rz_delay=4)),
    ('滞回 ±0.1', dict(rz_h=0.1)),
    ('滞回 ±0.2', dict(rz_h=0.2)),
    ('滞回 ±0.4', dict(rz_h=0.4)),
    ('二阶导窗口 4周', dict(rz_n=4)),
    ('6周', dict(rz_n=6)),
    ('10周', dict(rz_n=10)),
    ('13周', dict(rz_n=13)),
    ('修正窗口 8周', dict(rz_x=8)),
    ('修正窗口 26周', dict(rz_x=26)),
):
    e = U.rv.events(dict(UB, **u), D.rz if (dict(UB, **u)['rz_n'], dict(UB, **u)['rz_x']) == (8, 13) else None)
    show('B6', n, E.run(S=U.signals(u)), f'{len([q for q in e if q>="2007"])}次')
z = np.ones(D.n, bool)
S = dict(S0)
S['rzwin'] = z
show('B6', '闸门永远关（=去掉熊市闸门）', E.run(S=S))
print('=== B7 长债过滤')
for l in (0, 1, 2, 3, 5, 10):
    show('B7', f'滞后 {l} 天', E.run(dict(bond_lag=l)))
for n, k in (('用 10 年', 'DGS10'), ('用 20 年', 'DGS20'), ('用 2 年', 'DGS2')):
    try:
        g = fr(k) * 100
    except Exception as e:
        print(k, '没有数据')
        continue
    D2 = Data()
    D2.dgs = g.reindex(pd.DatetimeIndex(D.dates)).ffill(limit=5).values
    show('B7', n + '期国债', Engine(D2).run())
D2 = Data()
t = -np.log(yh('TLT', 'adj')) * 100 / 17 * 100 / 100
D2.dgs = (t * 100).reindex(pd.DatetimeIndex(D.dates)).ffill().values
show('B7', '用 TLT 价格换算（久期17）', Engine(D2).run())
for a, c in ((30, 20), (40, 30), (60, 50), (75, 60), (100, 80)):
    show('B7', f'开{a}/关{c} bp', E.run(dict(bond_on=a, bond_off=c)))
print('=== B8 信用输入替换（规则与参数不变）')
nas = U.cr.nas


def credit(s, name, lag=1):
    cr = C.Credit(s, nas)
    S = dict(S0)
    S.update(cr.to_panel(D, dict(UB, ccc_lag=lag)))
    r = slice(D.start, D.sig_end + 1)
    m = E.run(S=S)
    show(
        'B8',
        name,
        m,
        '天数 见顶%d 压力%d 高于%d；与CCC重合 压力%.0f%% 高于%.0f%%'
        % (
            S['top'][r].sum(),
            S['stress'][r].sum(),
            S['above'][r].sum(),
            100 * (S['stress'] & S0['stress'])[r].sum() / max(1, S0['stress'][r].sum()),
            100 * (S['above'] & S0['above'])[r].sum() / max(1, S0['above'][r].sum()),
        ),
    )


credit(ser(R0 := UP + '/ccc-spread/data/ccc_oas.csv'), 'CCC（原）')
credit(ser(UP + '/ccc-spread/data/bb_oas.csv'), 'BB 利差')
credit(fr('BAA10Y'), 'Moody Baa−10Y', 2)
credit(fr('AAA10Y'), 'Moody Aaa−10Y', 2)
credit((ser(R0) - ser(UP + '/ccc-spread/data/bb_oas.csv')).dropna(), 'CCC−BB 差')
credit(yh('VIX'), 'VIX（当成利差）')
credit(fr('NFCI') if os.path.exists(Y + 'fred/NFCI.csv') else yh('VIX'), 'NFCI（周，会修订）', 5)
h = yh('HYG', 'adj')
i = yh('IEF', 'adj')
x = (-np.log(h / i) * 100 + 100).dropna()
credit(x, 'HYG/IEF 价比（2007-04 起）')
S = dict(S0)
[S.__setitem__(k, np.zeros(D.n, bool)) for k in ('top', 'stress', 'above')]
show('B8', '完全没有信用规则', E.run(S=S))
json.dump(OUT, open(W + '/b3678.json', 'w'), ensure_ascii=False)
