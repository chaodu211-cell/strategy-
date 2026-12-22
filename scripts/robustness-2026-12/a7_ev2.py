"""当时快照里看到的信号 vs 现在面板；价格 vs 现在面板收益。"""

from paths import REPO
import sys, glob
from core import *

D = Data()
rows = {}
for f in sorted(glob.glob(REPO + '/tracking/evidence/*.json')):
    d = json.load(open(f))
    for r in d['modelRows']:
        rows.setdefault(r['date'], []).append((d['observedAt'], r))
B = dict(red='red', red_ad='red_ad', blue='blue', blue_soft='blue_soft', yellow='yellow')
C = dict(above='above200', stress='stress', top='top', bot='bot')
print('有快照的交易日', len(rows), min(rows), max(rows))
bad = []
tdc = []
for dt, v in sorted(rows.items()):
    i = D.idx.get(dt)
    if i is None:
        print('不在面板', dt)
        continue
    o, r = v[0]
    for k, q in B.items():
        if bool(r['fit'][q]) != bool(D.S[k][i]):
            bad.append((dt, k, r['fit'][q], bool(D.S[k][i])))
    for k, q in C.items():
        if bool(r['credit'][q]) != bool(D.S[k][i]):
            bad.append((dt, k, r['credit'][q], bool(D.S[k][i])))
    if r['fit'].get('tdc') is not None:
        tdc.append((dt, round(r['fit']['tdc'] - D.tdc[i], 1)))
print('当时看到 ≠ 现在面板:', bad)
print('TDC 差>0.3:', [x for x in tdc if abs(x[1]) > 0.3])
ds = sorted(rows)
miss = [str(d) for d in D.dates[D.idx['2026-10-27'] : D.sig_end + 1] if str(d) not in rows]
print('没有快照的交易日', miss)
G = [
    (json.load(open(f))['observedAt'][:10], json.load(open(f)).get('gfsiSignals'))
    for f in sorted(glob.glob(REPO + '/tracking/evidence/*.json'))[::6]
]
last = None
for d, g in G:
    if g and (tuple(g['events']), tuple(g.get('restarts', {}))) != last:
        last = (tuple(g['events']), tuple(g.get('restarts', {})))
        print('GFSI 事件表变化', d, 'through', g['through'], len(last[0]), last[0][-3:], last[1])
