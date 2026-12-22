"""GFSI 仓库每一版 daily.csv：当时发布的 3 年分位 vs 今天的版本；用每一版重放交易信号。"""

from paths import UP
import subprocess, io, sys
import numpy as np, pandas as pd, ups_credit as C

R = UP + '/GFSI'
g = lambda *a: subprocess.run(['git', '-C', R, *a], capture_output=True, text=True).stdout
log = [
    l.split('|') for l in g('log', '--format=%h|%ad|%s', '--date=iso', '--', 'output/web/daily.csv').strip().split('\n')
]
print('版本数', len(log))
now = pd.read_csv(R + '/output/web/daily.csv', index_col=0, parse_dates=True)
G = C.Gfsi()
cur = None
for h, d, s in log[::-1]:
    t = g('show', f'{h}:output/web/daily.csv')
    try:
        x = pd.read_csv(io.StringIO(t), index_col=0, parse_dates=True)
    except Exception as e:
        print(h, 'bad', e)
        continue
    col = 'pct3y' if 'pct3y' in x else None
    if col is None:
        print(h, d[:10], '列', list(x.columns)[:12])
        continue
    j = x.index.intersection(now.index)
    e = (x.pct3y.reindex(j) - now.pct3y.reindex(j)).abs()
    k = [c for c in G.idx if c <= x.index[-1]]
    pct = x.pct3y.astype(float).reindex(G.idx).ffill(limit=3)
    pct[G.idx > x.index[-1]] = np.nan
    b, r = G.events(C.U0, pct=pct)
    ev = [str(q.date()) for q in b if q <= x.index[-1]]
    rr = [str(q.date()) for q in r if q <= x.index[-1]]
    print(
        h,
        d[:16],
        '至',
        x.index[-1].date(),
        f'分位差>2 的天数 {int((e>2).sum())} (>10: {int((e>10).sum())}) 最大 {e.max():.0f}',
        '信号',
        len(ev),
        '重启',
        rr,
        '' if ev == cur else '→ ' + str(ev),
    )
    cur = ev
