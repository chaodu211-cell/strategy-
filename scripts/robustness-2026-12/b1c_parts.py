"""B1 去掉单个分项（红点5项、蓝点4项、TDC3项）；保证金：3倍ETF 维持保证金75% 时有多少天不够；2009-05 无工具那几天。"""

import sys
from upstream import *
import ups_bw as B, pandas as pd, pickle

D = Data()
E = Engine(D)
U = Up(D)
b = U.run(E, full=True)
r = slice(D.start, D.sig_end + 1)
S0 = U.signals()
O = {}


def gr(m):
    ds = b['sharpe'] - m['sharpe']
    dm = (b['mdd'] - m['mdd']) * 100
    return '脆弱' if ds > 0.25 or dm > 10 else '敏感' if ds > 0.10 or dm > 5 else '稳'


def show(n, m, x=''):
    O[n] = [float(m[k]) for k in ('cagr', 'mdd', 'sharpe')]
    print(f"{n:28s} 年化{m['cagr']*100:5.1f}% 回撤{m['mdd']*100:6.1f}% 夏普{m['sharpe']:.3f} {gr(m)} {x}")


show('基准', b)
for k, n in (
    ('w_narrow', '市值跑赢等权'),
    ('w_top2', 'TOP2 行业占比'),
    ('w_lev', '杠杆'),
    ('w_vix', 'VIX'),
    ('w_share', '前10%个股成交占比'),
):
    S = U.signals({k: 0.0})
    show(
        '红点去掉 ' + n,
        E.run(S=S),
        '红点天数 %d→%d 空心 %d→%d'
        % (S0['red'][r].sum(), S['red'][r].sum(), S0['red_ad'][r].sum(), S['red_ad'][r].sum()),
    )
show('红点五项等权', E.run(S=U.signals({k: 1.0 for k in ('w_narrow', 'w_top2', 'w_lev', 'w_vix', 'w_share')})))
for k in ('top2', 'ma20', 'lev', 'erp'):
    S = U.signals(dict(blue_drop=k))
    show(
        '蓝点去掉 ' + k,
        E.run(S=S),
        '蓝点天数 %d→%d 三角 %d→%d' % (S0['blue'][r].sum(), S['blue'][r].sum(), S0['tri'][r].sum(), S['tri'][r].sum()),
    )
P = pickle.load(open(W + '/bw_full.pkl', 'rb'))
L = P['T']['legs']
t0 = U.bw.tdc.copy()
print('TDC 三条腿', list(L.columns))
for k in L.columns:
    x = L.drop(columns=k).mean(axis=1).reindex(U.bw.tidx).values
    U.bw.tdc = x
    U.c.clear()
    S = U.signals()
    j = pd.Series(x, U.bw.tidx).reindex(pd.DatetimeIndex(D.dates)).values
    S['tdc'] = np.where(np.isnan(j), D.tdc, j)
    show('黄点去掉 ' + str(k), E.run(S=S), '黄点次数 %d→%d' % (S0['yellow'][r].sum(), S['yellow'][r].sum()))
    U.bw.tdc = t0
U.c.clear()
h = b['hold']
bil = h[:, 1]
w = 1 - bil
d = D.dates[D.start :]
m = w > 1 + 1e-9
br = w > 4 / 3 + 1e-6
print(
    '持有融资仓位的天数',
    int(m.sum()),
    '其中权益/市值 <75% 的天数',
    int(br.sum()),
    '(%.0f%%)' % (100 * br.sum() / m.sum()),
    '最低权益比 %.1f%%' % (100 / w.max()),
    '于',
    str(d[w.argmax()]),
)
ep = np.flatnonzero(br & ~np.r_[False, br[:-1]])
print('分成', len(ep), '段；年份', pd.Series([str(d[i])[:4] for i in ep]).value_counts().sort_index().to_dict())
a, z = D.idx['2009-04-28'], D.idx['2009-05-15']
print('2009-05：日期 选品 工具 目标 SOXX涨跌 QQQ涨跌 组合')
for i in range(a, z + 1):
    t = D.tool[i, b['sel'][i]]
    k = i - D.start
    print(
        D.dates[i],
        'SOXX' if b['sel'][i] else 'QQQ',
        D.sym[t] if t >= 0 else '无工具',
        round(b['exp'][i], 2),
        '%.1f%%' % (D.rx[i] * 100),
        '%.1f%%' % (D.rq[i] * 100),
        '%.1f%%' % ((b['nav'][k] / b['nav'][k - 1] - 1) * 100),
        '可用',
        [D.sym[j] for j in range(len(D.sym)) if (D.trad[i] >> j) & 1 and D.und[j] == 'SOXX'],
    )
json.dump(O, open(W + '/b1c.json', 'w'), ensure_ascii=False)
