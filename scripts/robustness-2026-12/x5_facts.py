"""写报告前补的几个数：候选改法在基准参数上的成绩（含前后两段）、账本差距逐日拆分、当前持仓。"""

from paths import REPO
import sys
from core import *

D = Data()
E = Engine(D)
c = D.idx['2017-10-17'] - D.start
sh = lambda x: x.mean() / x.std(ddof=1) * 252**0.5
O = {}
V = {
    '现行': {},
    '3倍上限': dict(max_weight=1.0),
    '去空心红': dict(on_red_ad=0),
    '3倍上限+去空心红': dict(max_weight=1.0, on_red_ad=0),
    '去见顶': dict(on_top=0),
    '去空心红+去见顶': dict(on_red_ad=0, on_top=0),
    '抄底改3倍': dict(tri_value=3.0, gfsi_value=3.0),
    '两档红点都去': dict(on_red=0, on_red_ad=0),
}
print('方案 年化 回撤 夏普 | 前夏普 后夏普 | 晚一天+成本×3 夏普/回撤 | 2022 2008 | 最高敞口 融资天数')
for n, p in V.items():
    m = E.run(p, full=True)
    r = m['nav'][1:] / m['nav'][:-1] - 1
    q = E.run(dict(p, delay=1, cost_mult=3.0))
    d = D.dates[D.start + 1 :].astype('datetime64[Y]').astype(int) + 1970
    w = 1 - m['hold'][:, 1]
    O[n] = dict(
        cagr=float(m['cagr']),
        mdd=float(m['mdd']),
        sharpe=float(m['sharpe']),
        before=float(sh(r[:c])),
        after=float(sh(r[c:])),
        hard=[float(q['sharpe']), float(q['mdd'])],
        lever_days=int((w > 1 + 1e-9).sum()),
    )
    print(
        f"{n:16s} {m['cagr']*100:5.1f} {m['mdd']*100:6.1f} {m['sharpe']:.3f} | {O[n]['before']:.2f} {O[n]['after']:.2f} | {q['sharpe']:.3f} {q['mdd']*100:.1f} | {np.prod(1+r[d==2022])-1:+.0%} {np.prod(1+r[d==2008])-1:+.0%} | {m['hold'][:,0].max():.2f} {O[n]['lever_days']}"
    )
json.dump(O, open(W + '/x5.json', 'w'), ensure_ascii=False)
S0 = {k: v.copy() for k, v in D.S.items()}
none = dict(S0, **{k: np.zeros(D.n, bool) for k in ('top', 'stress', 'above')})
lost = {}
print('CCC 断供（三种 CCC 信号全无，封顶也随之失效）：底仓降到 b 倍')
for b in (3, 2.5, 2, 1.5):
    base = E.run(dict(base_exp=b), S=none)
    every = E.run(dict(base_exp=b, blue_value=b, tri_value=4 * b / 3, gfsi_value=4 * b / 3), S=none)
    lost[str(b)] = [[float(m[k]) for k in ('cagr', 'mdd', 'sharpe')] for m in (base, every)]
    t = [f"{m['cagr']*100:.1f}% / {m['mdd']*100:.1f}% / {m['sharpe']:.3f}" for m in (base, every)]
    print(f'  b={b}  只降底仓 {t[0]}   抄底同比例降 {t[1]}')
json.dump(lost, open(W + '/x5_lost.json', 'w'))
T = json.load(open(W + '/e1_chain.json'))
print(len(T), '行，键', list(T[0]))
g = [(t['date'], np.log1p(t['live']) - np.log1p(t['same'])) for t in T]
tot = sum(v for _, v in g)
print('对数差合计 %.4f' % tot, '最大几天', [(a, round(v, 4)) for a, v in sorted(g, key=lambda x: -abs(x[1]))[:8]])
print('除 12-10 外合计 %.4f' % (tot - dict(g)['2026-12-10']))
s = json.load(open(REPO + '/tracking/state.json'))
print(list(s)[:12])
x = [z for z in s['strategies'] if z['id'].startswith('custom')][-1]
print(x['id'], {k: (v if len(str(v)) < 200 else type(v).__name__) for k, v in x.items()})
for k, v in x.items():
    if isinstance(v, list) and v:
        print(k, len(v), json.dumps(v[-1], ensure_ascii=False)[:900])
