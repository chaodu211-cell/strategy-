"""截断重放：只给 best-weights 截止日 T 以前的原始文件，整条重算，历史信号必须与全样本一致。"""

from paths import ROB
import sys, os, io, contextlib

T = sys.argv[1]
B = ROB + '/work/bw'
sys.path.insert(0, B)
os.chdir(B)
import numpy as np, pandas as pd, warnings, pickle

warnings.filterwarnings('ignore')
import engine as E, alt_engine as A, tdc_signal as TD, single_lev as SL

t = pd.Timestamp(T)
l0 = E.load
E.load = lambda k: (lambda d: None if d is None else (d[d.index <= t] if len(d[d.index <= t]) else None))(l0(k))
r0 = E._load_rate
E._load_rate = lambda f: (lambda s: None if s is None else s[s.index <= t])(r0(f))
lv = E.load_vix
E.load_vix = lambda idx: lv(idx)
rd = TD._read
TD._read = lambda raw, s: (lambda c: None if c is None or not len(c[c.index <= t]) else c[c.index <= t])(rd(raw, s))
P = pickle.load(open(ROB + '/work/bw_full.pkl', 'rb'))
with contextlib.redirect_stdout(io.StringIO()):
    rawdf, meta, spy, _ = E.build_indicators()
    idx = rawdf.index
    dirs = E.direction(spy, idx)
    _, adj, _, _ = E.compose(rawdf, dirs)
    lp, _ = E.leverage_monitor(rawdf)
    temp = A.alt_temperature(A.alt_inputs(rawdf, adj, lp, spy, idx))
    rf = rawdf.copy()
    for k, v in {'turnover': '_turnover_daily', 'advancing': '_advancing_daily', 'leverage': '_leverage_daily'}.items():
        rf[k] = rawdf[v]
    _, adjf, _, _ = E.compose(rf, dirs, fast=True)
    bt = A.blue_temperature(adjf, judge=True, erp_w=rawdf.get('_erp_w'))
    rp = E.repricing_regime(E.load_real_rate(), E.load_nominal_rate())
    V = A.validity(temp, E.load('QQQ')['close'].reindex(idx))
    TT = TD.compute(E.RAW)
al = lambda s, i: s.reindex(i.union(s.index)).astype(float).ffill().reindex(i).fillna(0).astype(bool)
c = ((bt < 21.8) & (E.load_vix(idx) >= 30)).fillna(False)
c1 = ((P['bt'] < 21.8) & (P['vix'] >= 30)).fillna(False).reindex(idx)
r, r1 = al(rp, idx), al(P['rp'], P['temp'].index).reindex(idx)
q = {
    '红': (V['hot'], P['V']['hot']),
    '空心红': (V['hot_ad'], P['V']['hot_ad']),
    '蓝': (c & ~r, c1 & ~r1),
    '空心蓝': (c & r, c1 & r1),
    '黄': (TT['red'], P['T']['red']),
}
print(
    '截止',
    T,
    '行',
    len(idx),
    {k: f"{int(a.sum())} 个，不同 {int((a.values!=b.reindex(a.index).values).sum())}" for k, (a, b) in q.items()},
    '红点温度最大差 %.1e' % (temp - P['temp'].reindex(idx)).abs().max(),
    '蓝 %.1e' % (bt - P['bt'].reindex(idx)).abs().max(),
    'TDC %.1e' % (TT['tdc'] - P['T']['tdc'].reindex(TT['tdc'].index)).abs().max(),
)
d = (temp - P['temp'].reindex(idx)).abs()
d = d[d > 1e-9]
e = (bt - P['bt'].reindex(idx)).abs()
e = e[e > 1e-9]
print(
    '   红点温度有差的日子',
    len(d),
    d.index[0].date() if len(d) else '',
    d.index[-1].date() if len(d) else '',
    '蓝',
    len(e),
    e.index[0].date() if len(e) else '',
)
n0 = set(E.load_stocks())
E.load = l0
n1 = set(E.load_stocks())
import members as MB

led = MB.load()
j = [(s, int(MB.active(led, s, E.load(s).index[E.load(s).index <= t]).sum())) for s in n1 - n0]
print('   当时不足 30 日的新成员', [x for x in j if x[1] > 0][:8])
