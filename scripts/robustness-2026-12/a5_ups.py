"""A5：可调参的上游重算（ups_bw）在原参数下与面板逐日比。"""

import sys, time
from core import *
import ups_bw as B

D = Data()
M = B.BW()
M.set_s41(B.s41_repo())
t = time.time()
S = M.to_panel(D, B.U0)
print('first', round(time.time() - t, 2))
t = time.time()
M.c.clear()
S = M.to_panel(D, B.U0)
print('cold ms', round((time.time() - t) * 1000))
t = time.time()
S = M.to_panel(D, B.U0)
print('warm ms', round((time.time() - t) * 1000, 1))
r = (np.arange(D.n) >= D.start - 1) & (np.arange(D.n) <= D.sig_end)
for k in S:
    d = np.flatnonzero((S[k] != D.S[k]) & r)
    print(
        k, int(D.S[k][r].sum()), int(S[k][r].sum()), '不同', len(d), [(str(D.dates[i]), bool(S[k][i])) for i in d[:10]]
    )
print('VIX事件 through', D.raw['vix']['through'], sorted(D.raw['vix']['events']))
