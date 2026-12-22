"""E1：账本 vs 同配置回放（今天的面板、信号次日成交）；再与现行配置回放、QQQ 比。"""

from paths import REPO
import json, numpy as np, pandas as pd, sys

from core import *

R = json.load(open(W + '/e1_replay.json'))
st = json.load(open(REPO + '/tracking/state.json'))
D = Data()
q = pd.Series(D.PQ, [str(x) for x in D.dates])
cal = [str(x) for x in D.dates]
pos = {d: i for i, d in enumerate(cal)}
rep = {k: pd.Series({h['date']: h['nav'] for h in v['history']}) for k, v in R.items()}
cur = rep['custom-exeter-15c']
rows = []
print(f"{'版本':24s} {'区间':24s} 账本   同配置回放  差     现行配置回放  QQQ")
for s in st['strategies']:
    if not s['id'].startswith('custom'):
        continue
    p = s['points']
    a, b = p[0]['date'], p[-1]['date']
    r = rep[s['id']]
    if len(p) < 2:
        continue
    L = p[-1]['nav'] / p[0]['nav'] - 1
    x = r[b] / r[a] - 1
    y = cur[b] / cur[a] - 1
    z = q[b] / q[a] - 1
    print(f"{s['id']:24s} {a}~{b} {L*100:6.1f}% {x*100:6.1f}% {(L-x)*100:+6.1f}pp {y*100:6.1f}% {z*100:6.1f}%")
S = {s['id']: s for s in st['strategies']}
# 实际跟踪过的那条链：各版本只取它登记生效期内的日收益
seg = [
    ('custom-chao-1', '2026-10-28', '2026-11-06'),
    ('custom-chao-1-combined', '2026-11-06', '2026-11-13'),
    ('custom-exeter', '2026-11-16', '2026-12-04'),
    ('custom-exeter-gfsi', '2026-12-04', '2026-12-07'),
    ('custom-exeter-bb', '2026-12-07', '2026-12-14'),
    ('custom-exeter-15c', '2026-12-14', '2026-12-21'),
]
chain = []
for k, a, b in seg:
    p = {x['date']: x for x in S[k]['points']}
    ds = [d for d in p if a <= d <= b]
    prev = None
    if k == 'custom-exeter-15c':
        prev = {x['date']: x for x in S['custom-exeter-bb']['points']}['2026-12-14']
    for d in sorted(ds):
        x = p[d]
        if prev is not None and d > a:
            i = pos[d]
            lag = i - pos[x['signalDate']]
            chain.append(
                (
                    d,
                    k,
                    x['nav'] / prev['nav'] - 1,
                    lag,
                    sum(v * 3 for t, v in prev['weights'].items() if t in ('TQQQ', 'SOXL')),
                    rep[k][d] / rep[k][cal[i - 1]] - 1,
                    cur[d] / cur[cal[i - 1]] - 1,
                    q[d] / q[cal[i - 1]] - 1,
                    x.get('rebalanced'),
                    x['signalDate'],
                )
            )
        prev = x
T = pd.DataFrame(chain, columns=['date', 'ver', 'live', 'lag', 'exp', 'same', 'cur', 'qqq', 'reb', 'sig'])
f = lambda c: (1 + T[c]).prod() - 1
print(
    T.to_string(
        formatters={c: (lambda v: f'{v*100:6.2f}') for c in ('live', 'same', 'cur', 'qqq')}
        | {'exp': lambda v: f'{v:.2f}'},
        index=False,
    )
)
print(
    '链接起来（缺 11-13→11-16 那天）：账本 %.1f%%，同配置回放 %.1f%%，现行配置回放 %.1f%%，QQQ %.1f%%'
    % tuple(100 * f(c) for c in ('live', 'same', 'cur', 'qqq'))
)
allp = [
    (x['date'], pos[x['date']] - pos[x['signalDate']]) for k, a, b in seg for x in S[k]['points'] if a <= x['date'] <= b
]
lg = pd.Series(dict(allp))
print('成交日 − 信号日（交易日）：', lg.value_counts().sort_index().to_dict(), '平均 %.2f；回测口径=1' % lg.mean())
T.to_json(W + '/e1_chain.json', orient='records')
n = [(k, R[k]['metrics']) for k in R]
json.dump({k: {a: m[a] for a in ('cagr', 'mdd', 'sharpe')} for k, m in n}, open(W + '/e1_versions.json', 'w'))
# 近 40 天在历史里的位置
b = Engine(D).run(full=True)
nv = b['nav']
h = 40
x = nv[h:] / nv[:-h] - 1
qn = np.r_[1, np.cumprod(1 + D.rq[D.start + 1 :])]
e = x - (qn[h:] / qn[:-h] - 1)
i0 = pos['2026-10-22'] - D.start
k = len(nv) - 1 - i0
X = nv[k:] / nv[:-k] - 1
Q = qn[k:] / qn[:-k] - 1
print(
    f'冻结后 {k} 天：回测 {X[-1]*100:.1f}% QQQ {Q[-1]*100:.1f}% 超额 {100*(X[-1]-Q[-1]):.1f}pp；在全部滚动 {k} 天里收益排第 {100*(X<=X[-1]).mean():.0f} 百分位，超额排第 {100*((X-Q)<=(X[-1]-Q[-1])).mean():.0f} 百分位'
)
