"""优化方案的网站引擎核对：导出 16 份信号表 → opt_site.mjs（网站原引擎）→ 与本地引擎逐份、逐组合对数。"""

import subprocess
from opt_now import *

HERE = os.path.dirname(os.path.abspath(__file__))
BITS = ['red', 'red_ad', 'blue', 'blue_soft', 'yellow', 'top', 'bot', 'stress', 'above']


def pack(S):
    n = D.sig_end + 1
    m = sum((S[k][:n].astype(int) << i) for i, k in enumerate(BITS))
    day = lambda k: [str(D.dates[i]) for i in np.flatnonzero(S[k][:n])]
    return dict(mask=m.tolist(), tri=day('tri'), gfsi=day('gfsi'), rz=[int(v) for v in S['rzwin']])


SS = [U.signals(u, 63) for u in SETS]
json.dump(dict(members=[pack(S) for S in SS], sigEnd=int(D.sig_end)), open(W + '/opt_site_in.json', 'w'))
r = subprocess.run(['node', HERE + '/opt_site.mjs'], capture_output=True, text=True)
if r.returncode:
    sys.exit(r.stderr[-1500:])
O = json.load(open(W + '/opt_site_out.json'))
gap = lambda a, m: max(abs(a[k] - m[k]) for k in ('cagr', 'mdd', 'sharpe'))
d = [gap(E.run({}, S=S), m) for S, m in zip(SS, O['members'])]
print('16 份逐份（网站原引擎）：', '；'.join(f3(m) for m in O['members']))
print(f'16 份与本地引擎的最大差 {max(d):.1e}')
for k in ('base', 'a1'):
    print(f'{NN[k]:22s} {f3(O[k])}  差 {gap(line(sleeves(k), **how(k)), O[k]):.1e}')
for k in ('base75', 'base50', 'P', 'P75', 'P50', 'b3+P75'):
    o = O[k]
    hold = ' '.join(f'{s} {v:.1%}' for s, v in o['hold'])
    print(f"{NN[k]:22s} {f3(o['metrics'])}  差 {gap(line(sleeves(k), **how(k)), o['metrics']):.1e} | {o['signalDate']} 的目标 {hold}")
