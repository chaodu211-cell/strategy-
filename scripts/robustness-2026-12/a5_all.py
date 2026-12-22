"""A5：全部上游信号从原始数据重算后喂给 Exeter，净值与用面板信号时比。"""

import sys, time
from upstream import *

D = Data()
E = Engine(D)
a = E.run(full=True)
U = Up(D)
b = U.run(E, full=True)
print(
    '全部信号重算后 vs 面板：净值最大相对差',
    np.abs(b['nav'] / a['nav'] - 1).max(),
    {k: round(float(b[k]), 6) for k in ('cagr', 'mdd', 'sharpe')},
)
t = time.time()
rnd = np.random.default_rng(1)
for i in range(40):
    U.run(
        E,
        u=dict(
            red_q=96 + rnd.random() * 2,
            ccc_pct=94 + rnd.random() * 2,
            gf_r=7 + rnd.random() * 2,
            rz_n=int(rnd.integers(6, 11)),
            red_pctwin=int(rnd.integers(200, 316)),
            bb_ma=int(rnd.integers(160, 241)),
        ),
    )
print('每次联合扰动 ms', round((time.time() - t) / 40 * 1000, 1))
