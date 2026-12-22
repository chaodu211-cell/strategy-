"""成分股矩阵：从原始行情重算 top2 / 前10%占比 / 站上MA20 / TDC 内部损伤三项，可任意抽掉股票。"""

from paths import ROB
import sys, os, json, pickle, time

B = ROB + '/work/bw'
sys.path.insert(0, B)
os.chdir(B)
import numpy as np, pandas as pd, numba as nb, warnings

warnings.filterwarnings('ignore')
import engine as E, members as MB, tdc_signal as TD

P = pickle.load(open(ROB + '/work/bw_full.pkl', 'rb'))
idx = P['rawdf'].index
led = MB.load()
syms = [t for t in E.STOCKS if os.path.exists(f'raw/{t}.csv')]
n, m = len(idx), len(syms)
spy_idx = P['T']['tdc'].index
CL = np.full((n, m), np.nan, np.float64)
DV = np.full((n, m), np.nan)
AC = np.zeros((n, m), bool)
for j, t in enumerate(syms):
    d = E.load(t)
    a = MB.active(led, t, d.index) if led else np.ones(len(d), bool)
    a = np.asarray(a, bool)
    x = d.reindex(idx)
    CL[:, j] = x.close.values
    DV[:, j] = (x.rawclose * x.volume).values
    aa = pd.Series(a, d.index).reindex(idx).fillna(False).values.astype(bool)
    AC[:, j] = aa & x.close.notna().values
    if a.sum() <= 30:
        AC[:, j] = False
sec = [E.SECTOR_OF[t] for t in syms]
S = sorted(set(sec))
SE = np.array([S.index(x) for x in sec])
pickle.dump(
    dict(idx=idx, syms=syms, CL=CL.astype(np.float64), DV=DV, AC=AC, SE=SE, nsec=len(S)), open(ROB + '/work/members.pkl', 'wb')
)
print(n, m, len(S), AC.sum(1)[[0, 2000, 4000, -1]])
