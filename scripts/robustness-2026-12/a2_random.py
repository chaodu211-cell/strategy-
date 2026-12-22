"""A2：随机抽 60 组参数和开关，两个引擎的绩效逐组对数。"""

from paths import REPO
import sys, json, subprocess, random, numpy as np

from core import *

G = json.load(open(REPO + '/docs/robustness-2026-12/grid.json'))['params']
skipn = {'rz_n', 'rz_x', 'rz_h'}
gs = [g for g in G if g['name'] in BASE]
rnd = random.Random(20261222)
V = []
sw = [
    'on_red',
    'on_red_ad',
    'on_blue',
    'on_yellow',
    'on_top',
    'on_stress',
    'on_above',
    'on_tri',
    'on_gfsi',
    'on_gate',
    'on_rz',
    'on_cap',
    'on_release',
    'on_bbconf',
    'on_gfsi_above',
    'on_blue_capcmp',
    'on_vote',
]
for k in range(60):
    p = {}
    for g in rnd.sample(gs, rnd.choice([1, 3, 8, len(gs)])):
        p[g['name']] = rnd.choice(g['grid'])
    for s in rnd.sample(sw, rnd.choice([0, 0, 1, 3])):
        p[s] = 0
    if p.get('on_cap') == 0:
        p['on_gfsi_above'] = 0
    V.append(p)
json.dump(V, open(W + '/variants.json', 'w'))
r = subprocess.run(['node', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'a2_variants.mjs')], capture_output=True, text=True)
print(r.stderr[-1500:])
O = json.load(open(W + '/variants_out.json'))
E = Engine(Data())
worst = 0
bad = 0
for p, o in zip(V, O):
    q = dict(p)
    D = E.D
    if 'rz_days' in q:
        D.rzwin = D.rz_state(D.raw['rzEvents'], int(q['rz_days']))
    else:
        D.rzwin = D.rz_state(D.raw['rzEvents'], 63)
    m = E.run(q)
    if 'err' in o:
        print('JS err', o['err'][:100], p)
        continue
    d = max(abs(m['sharpe'] - o['sharpe']), abs(m['cagr'] - o['cagr']), abs(m['mdd'] - o['mdd']))
    worst = max(worst, d)
    if d > 1e-6:
        bad += 1
        print(
            round(d, 5),
            {k: round(float(m[k]), 4) for k in ('cagr', 'mdd', 'sharpe')},
            {k: round(o[k], 4) for k in ('cagr', 'mdd', 'sharpe')},
            p,
        )
print('variants', len(V), 'worst abs diff', worst, 'bad', bad)
