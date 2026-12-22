"""用 best-weights 自己的代码、从原始行情把红/蓝/黄点整条重算一遍，存下所有中间量。"""

from paths import ROB
import sys, os, time, pickle

B = ROB + '/work/bw'
sys.path.insert(0, B)
os.chdir(B)
import numpy as np, pandas as pd, warnings

warnings.filterwarnings('ignore')
import engine as E, alt_engine as A, tdc_signal as TD, leverage as LV

t0 = time.time()
rawdf, meta, spy, _ = E.build_indicators()
idx = rawdf.index
print('indicators', round(time.time() - t0), idx[0].date(), idx[-1].date(), len(idx))
dirs = E.direction(spy, idx)
_, adj, _, _ = E.compose(rawdf, dirs)
lev_pct, _ = E.leverage_monitor(rawdf)
lev_pct2, info, lev_raw = A.lev_single(idx, lev_pct)
parts = A.alt_inputs(rawdf, adj, lev_pct2, spy, idx)
temp = A.alt_temperature(parts)
print('red temp', round(time.time() - t0))
rf = rawdf.copy()
for k, v in {'turnover': '_turnover_daily', 'advancing': '_advancing_daily', 'leverage': '_leverage_daily'}.items():
    rf[k] = rawdf[v]
_, adjf, _, _ = E.compose(rf, dirs, fast=True)
if lev_raw is not None:
    adjf = A.blue_lev_splice(adjf, dirs, lev_raw['ratio_daily'], fast=True)
bt = A.blue_temperature(adjf, judge=True, erp_w=rawdf.get('_erp_w'))
vix = E.load_vix(idx)
rr, nom = E.load_real_rate(), E.load_nominal_rate()
rp = E.repricing_regime(rr, nom)
V = A.validity(temp, E.load('QQQ')['close'].reindex(idx))
T = TD.compute(E.RAW)
gap = A.cap_vs_equal(spy['close'].reindex(idx), idx)
pickle.dump(
    dict(
        rawdf=rawdf,
        adj=adj,
        adjf=adjf,
        lev_pct=lev_pct,
        lev_pct2=lev_pct2,
        lev_raw=lev_raw,
        parts=parts,
        temp=temp,
        bt=bt,
        vix=vix,
        rr=rr,
        nom=nom,
        rp=rp,
        V=V,
        T=T,
        gap=gap,
        spy=spy,
        qqq=E.load('QQQ'),
        rsp=E.load('RSP'),
        dirs=dirs,
        info=info,
    ),
    open(ROB + '/work/bw_full.pkl', 'wb'),
)
print('done', round(time.time() - t0))
