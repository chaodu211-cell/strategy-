"""方案外：第二步只用已经发布的数据，能不能算出 16 套信号。
CCC、GFSI 本来就是从发布的 CSV 算的（ups_credit.py）；这里查红、蓝、黄点和 vix反转：best-weights 页面上的温度只保留一位小数。
页面数据是 fetch.py 存下的 bw_live.json。"""

import ups_bw as B
from opt_now import *
from paths import ROB

P = json.load(open(ROB + '/dl/bw_live.json'))
s = P['series']
f = lambda k: np.array([np.nan if v is None else float(v) for v in s[k]])
temp, fast, vix, tdc, px, rp = (f(k) for k in ('temperature_sell', 'temperature_fast', 'vix', 'tdc', 'ndx', 'repricing'))
dd = px / pd.Series(px).rolling(252, min_periods=60).max().values - 1
s41 = np.array([U.s41.get(d, np.nan) for d in s['dates']])
J = pd.Index(s['dates']).get_indexer([str(d) for d in D.dates])


def page(u):
    u = dict(UB, **u)
    t3 = B.rmin(temp, int(u['red_persist']))
    p = np.r_[np.nan, t3[:-1]]
    with np.errstate(invalid='ignore'):
        hot = [t3 > B.rquant(p, int(u[w]), min(504, int(u[w])), u[q] / 100) for w, q in (('red_win', 'red_q'), ('redad_win', 'redad_q'))]
        cold = (fast < u['blue_th']) & (vix >= u['blue_vix'])
    blue = cold & (rp != 1)
    tri = np.zeros(len(temp), bool)
    tri[B.release(blue, s41, int(u['vx_persist']), int(u['vx_window']))] = True
    yellow = B.tdc_fire(tdc, dd, u['tdc_th'], int(u['tdc_persist']), u['tdc_ddhi'] / 100, u['tdc_ddlo'] / 100, u['tdc_rearm'])
    out = dict(red=hot[0], red_ad=hot[1], blue=blue, blue_soft=cold & (rp == 1), yellow=yellow, tri=tri)
    return {k: np.where(J >= 0, v[J], False).astype(bool) for k, v in out.items()}


a, z = D.idx['2007-01-03'], D.sig_end + 1
print(f"页面 {P['generated_at']}，数据到 {P['as_of']}；比较 {D.dates[a]} ~ {D.dates[z - 1]} 共 {z - a} 个交易日")
sets = [{}] + SETS
R, L = [U.signals(u, 63) for u in sets], [page(u) for u in sets]
keys = list(L[0])
O = {}
for n, i in (('现行这一套', [0]), ('16 套', range(1, 17))):
    c = {k: [int((R[j][k][a:z] != L[j][k][a:z]).sum()) for j in i] for k in keys}
    O[n] = c
    print(n, '每套不同的天数（中位 / 最多）', {k: (float(np.median(v)), max(v)) for k, v in c.items()}, '| 真信号天数中位', {k: float(np.median([R[j][k][a:z].sum() for j in i])) for k in keys})
S1 = [dict(r, **l) for r, l in zip(R, L)]
for n, i, k in (('现行', [0], how('base')), ('16 套平均 + 七五折', range(1, 17), how('P75'))):
    x, y = (line([({}, S[j], 1 / len(i)) for j in i], **k) for S in (R, S1))
    O[n] = [[m[q] for q in ('cagr', 'mdd', 'sharpe')] for m in (x, y)]
    print(f"{n}：原始数据算 {f3(x)}，页面数据算 {f3(y)}；最新目标 {sum(x['now']):.2f} / {sum(y['now']):.2f} 倍")
one = [abs(line([({}, r, 1.0)])['sharpe'] - line([({}, q, 1.0)])['sharpe']) for r, q in zip(R[1:], S1[1:])]
print('16 套逐套，夏普最多差', round(max(one), 3))
json.dump(O, open(W + '/opt_pub.json', 'w'), ensure_ascii=False)
