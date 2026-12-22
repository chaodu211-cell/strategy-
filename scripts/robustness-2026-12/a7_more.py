"""A7：11-13 那天快照与现在不一致的来源；用 GFSI 各版本的事件跑 Exeter。"""

from paths import REPO, UP
import sys, glob, subprocess, io
from upstream import *
import pandas as pd

D = Data()
E = Engine(D)
U = Up(D)
for f in sorted(glob.glob(REPO + '/tracking/evidence/*.json')):
    d = json.load(open(f))
    for r in d['modelRows']:
        if r['date'] in ('2026-11-12', '2026-11-13', '2026-11-16'):
            c = r['credit']
            print(
                d['observedAt'][:16],
                r['date'],
                '信用日',
                c['date'],
                c['spread'],
                round(c['percentile'], 2),
                c['stress'],
            )
f = U.cr.flags(C.U0)
i = [U.cr.dates.get_loc(pd.Timestamp(x)) for x in ('2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13')]
U.cr.flags(C.U0)
print('现在重算', [(str(U.cr.dates[k].date()), U.cr.S[k], round(U.cr.pc[252][k], 2), bool(f['stress'][k])) for k in i])
print(
    '面板',
    [(str(D.dates[k]), D.obs[k], bool(D.S['stress'][k])) for k in range(D.idx['2026-11-11'], D.idx['2026-11-18'])],
)
R = UP + '/GFSI'
g = lambda *a: subprocess.run(['git', '-C', R, *a], capture_output=True, text=True).stdout
seen = {}
hist = g('log', '--reverse', '--format=%h', '--', 'output/web/daily.csv').split()
for h in hist:
    x = pd.read_csv(io.StringIO(g('show', f'{h}:output/web/daily.csv')), index_col=0, parse_dates=True)
    pct = x.pct3y.astype(float).reindex(U.gf.idx).ffill(limit=3)
    pct[U.gf.idx > x.index[-1]] = np.nan
    S = U.signals()
    S['gfsi'] = U.gf.to_panel(D, C.U0, pct=pct)
    for j in range(D.n):  # 那一版还没有的日子用现在的信号
        if D.dates[j] > np.datetime64(x.index[-1]) and D.S['gfsi'][j]:
            S['gfsi'][j] = True
    seen.setdefault(tuple(np.flatnonzero(S['gfsi'])), []).append(h)
print(f'用 GFSI 每一版的分位重算信号，再跑 Exeter：{len(hist)} 个版本，{len(seen)} 种不同的信号表')
for k, hs in seen.items():
    S = U.signals()
    S['gfsi'] = np.zeros(D.n, bool)
    S['gfsi'][list(k)] = True
    m = E.run(S=S)
    print(f'{hs[0]} 起 {len(hs)} 版', len(k), '年化%.1f%% 回撤%.1f%% 夏普%.3f' % (m['cagr'] * 100, m['mdd'] * 100, m['sharpe']))
S = U.signals()
S['gfsi'] = np.zeros(D.n, bool)
m = E.run(S=S)
print('无 GFSI', '年化%.1f%% 回撤%.1f%% 夏普%.3f' % (m['cagr'] * 100, m['mdd'] * 100, m['sharpe']))
