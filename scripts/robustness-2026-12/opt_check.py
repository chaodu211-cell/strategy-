"""优化候选新加的功能（回撤闸、封顶随时生效、只做 QQQ）与打了补丁的网站引擎逐组对数。"""

import json, subprocess, random
from core import *
from paths import REPO

HERE = os.path.dirname(os.path.abspath(__file__))
G = [g for g in json.load(open(REPO + '/docs/robustness-2026-12/grid.json'))['params'] if g['name'] in BASE]
R = random.Random(20261222)
V = [dict(dd_gate=1), dict(cap_mode=1), dict(cap_mode=2), dict(on_mom=0), dict(on_red=0, on_red_ad=0)]
while len(V) < 45:
    p = {g['name']: R.choice(g['grid'][1:4]) for g in R.sample(G, R.choice([2, 6, len(G)])) if g['name'] != 'rz_days'}
    p.update(R.choice([dict(dd_gate=1, dd_trig=R.choice([0.15, 0.2, 0.25])), dict(cap_mode=1), dict(cap_mode=2)]))
    if R.random() < 0.3:
        p['on_mom'] = 0
    V.append(p)
json.dump(V, open(W + '/opt_variants.json', 'w'))
r = subprocess.run(['node', HERE + '/a2_variants.mjs', 'opt_variants'], capture_output=True, text=True)
print(r.stderr[-800:])
O = json.load(open(W + '/opt_variants_out.json'))
E = Engine(Data())
bad = []
worst = 0
for p, o in zip(V, O):
    m = E.run(p)
    if 'err' in o:
        bad.append((o['err'][:120], p))
        continue
    d = max(abs(m[k] - o[k]) for k in ('sharpe', 'cagr', 'mdd'))
    worst = max(worst, d)
    if d > 1e-9:
        bad.append((d, p))
print(f'{len(V)} 组，最大差 {worst:.1e}，不一致 {len(bad)}', bad[:4])
