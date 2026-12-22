"""逐个参数扰动：上游改参数 → 重算信号 → 过 Exeter。"""

from paths import ROB, REPO
import sys
from upstream import *

D = Data()
E = Engine(D)
U = Up(D)
G = json.load(open(REPO + '/docs/robustness-2026-12/grid.json'))['params']
b = U.run(E, full=True)
mid = D.idx['2016-12-30']


def sub(n):
    r = n[1:] / n[:-1] - 1
    k = mid - D.start
    f = lambda x: x.mean() * 252 / (x.std(ddof=1) * 252**0.5)
    return f(r[:k]), f(r[k:])


h1, h2 = sub(b['nav'])
out = []
for g in G:
    row = dict(g, res=[])
    for v in g['grid']:
        if v is None:
            row['res'].append(None)
            continue
        p, u = ({g['name']: v}, {}) if g['name'] in BASE else ({}, {g['name']: v})
        if g['name'] == 'red_q' or g['name'] == 'redad_q':
            if v == 97.02:
                u = {}
        m = U.run(E, p, u, full=True)
        a = sub(m['nav'])
        row['res'].append(
            dict(v=v, **{k: float(m[k]) for k in ('cagr', 'mdd', 'sharpe', 'g', 'turn')}, s1=a[0], s2=a[1])
        )
    out.append(row)
json.dump(
    dict(base={k: float(b[k]) for k in ('cagr', 'mdd', 'sharpe', 'g', 'turn')}, base_sub=[h1, h2], rows=out),
    open(ROB + '/work/oat.json', 'w'),
)


def grade(r):
    ds = b['sharpe'] - r['sharpe']
    dm = (b['mdd'] - r['mdd']) * 100
    return '脆弱' if ds > 0.25 or dm > 10 else '敏感' if ds > 0.10 or dm > 5 else '稳'


print('基准 夏普%.3f 回撤%.1f%% | 前半 %.2f 后半 %.2f' % (b['sharpe'], b['mdd'] * 100, h1, h2))
for L in ('upstream', 'strategy'):
    n = [0, 0, 0]
    rk = []
    print('==', L)
    for r in [x for x in out if x['layer'] == L]:
        s = [x['sharpe'] if x else np.nan for x in r['res']]
        t = []
        for k in (1, 3):
            if r['res'][k]:
                q = grade(r['res'][k])
                n[['稳', '敏感', '脆弱'].index(q)] += 1
                t.append(q)
        ok = [x for x in s if x == x]
        rk.append(
            (sum(x < s[2] - 1e-9 for x in ok) + 0.5 * (sum(abs(x - s[2]) <= 1e-9 for x in ok) - 1)) / (len(ok) - 1)
        )
        print(
            f"{r['label'][:18]:18s}",
            ' '.join(
                '  --  ' if x is None else '%s:%.3f/%.0f' % (x['v'], x['sharpe'], x['mdd'] * 100) for x in r['res']
            ),
            '|',
            ' '.join(t),
            '| 名次%.2f' % rk[-1],
        )
    print(L, '一格：稳/敏感/脆弱', n, '稳占比 %.1f%%' % (100 * n[0] / sum(n)), '基准平均名次 %.3f' % np.mean(rk))
