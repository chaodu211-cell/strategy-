"""A5：红、蓝、黄点从原始行情重算，与面板、线上页面逐日比。"""

from paths import ROB
import sys
from core import *
import pandas as pd, pickle

P = pickle.load(open(ROB + '/work/bw_full.pkl', 'rb'))
D = Data()
pi = pd.DatetimeIndex(D.dates)
L = json.load(open(ROB + '/dl/bw_live.json'))
li = pd.DatetimeIndex(L['series']['dates'])
f = L['alerts']['flags']
idx = P['temp'].index
rp = P['rp']
rp_ = rp.reindex(idx.union(rp.index)).astype(float).ffill().reindex(idx).fillna(0).astype(bool)
cold = ((P['bt'] < 21.8) & (P['vix'] >= 30)).fillna(False)
mine = {
    'red': P['V']['hot'],
    'red_ad': P['V']['hot_ad'],
    'blue': cold & ~rp_,
    'blue_soft': cold & rp_,
    'yellow': P['T']['red'],
}
live = {'red': 'hot', 'red_ad': 'hot_ad', 'blue': 'cold', 'blue_soft': 'cold_soft', 'yellow': 'tdc'}
sel = (pi >= '2007-01-03') & (np.arange(D.n) <= D.sig_end)
print('信号    面板 重算 线上 | 重算≠面板  线上≠面板  (2007 起, 天)')
for k in mine:
    a = pd.Series(D.S[k], pi)[sel]
    b = mine[k].reindex(pi).fillna(False).astype(bool)[sel]
    c = pd.Series(f[live[k]], li).reindex(pi).fillna(False).astype(bool)[sel]
    d = a.index[(a != b)]
    e = a.index[a != c]
    print(
        f'{k:9s} {a.sum():4d} {b.sum():4d} {c.sum():4d} | {len(d):4d} {len(e):4d}',
        '重算差:',
        [(str(x.date()), '面板有' if a[x] else '重算有') for x in d][:12],
    )
    if len(e):
        print('          线上差:', [(str(x.date()), '面板有' if a[x] else '线上有') for x in e][:14])
for k, m in {
    'temperature_sell': P['temp'],
    'th_red': P['V']['th_red'],
    'th_adaptive': P['V']['th_ad'],
    'temperature_fast': P['bt'],
    'tdc': P['T']['tdc'],
    'erp_raw': P['rawdf']['erp'],
    'erp_w': P['rawdf']['_erp_w'],
}.items():
    v = pd.Series(L['series'][k], li, dtype=float)
    d = (m.reindex(li) - v).abs()
    print(
        f'{k:18s} 与线上页面: 中位差 {d.median():.3f} p99 {d.quantile(.99):.3f} 最大 {d.max():.2f} @{d.idxmax().date()}  差>0.15 的天数 {(d>.15).sum()} / {d.notna().sum()}'
    )
