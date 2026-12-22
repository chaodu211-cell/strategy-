"""A2：独立引擎与网站引擎逐日比目标、标的、闸门和净值。"""

import json, sys, time, numpy as np

from core import *

D = Data()
E = Engine(D)
t = time.time()
r = E.run(full=True)
print('first', time.time() - t)
t = time.time()
for _ in range(20):
    E.run()
print('per run ms', (time.time() - t) / 20 * 1000)
o = json.load(open(W + '/base_out.json'))
print({k: r[k] for k in ['cagr', 'mdd', 'sharpe', 'vol', 'g', 'turn', 'nreb']})
print(o['metrics'])
nav = np.array([h['nav'] for h in o['history']])
print('nav max rel diff', np.abs(r['nav'] / nav - 1).max(), len(nav), len(r['nav']))
T = o['targets']
e = np.array([x['exp'] for x in T])
print('target exposure max diff', np.abs(e - r['exp']).max(), 'days diff', int((np.abs(e - r['exp']) > 1e-9).sum()))
m = {
    'triangle': 7,
    'gfsi': 8,
    'red': 0,
    'red_ad': 1,
    'blue': 2,
    'yellow': 3,
    'ccc_top': 4,
    'ccc_stress': 5,
    'ccc_above': 6,
    None: -1,
}
w = np.array([m[x['win']] for x in T])
print('winner diff days', int((w != r['win']).sum()))
s = np.array([1 if x['sel'] == 'SOXX' else 0 for x in T])
print('selection diff days', int((s != r['sel']).sum()))
g = np.array([x['gate'] for x in T])
print('gate diff', np.abs(g - r['gate']).max())
bad = np.flatnonzero((np.abs(e - r['exp']) > 1e-9) | (s != r['sel']))
print([(str(D.dates[i]), e[i], r['exp'][i], T[i]['state'], int(r['win'][i])) for i in bad[:15]])
