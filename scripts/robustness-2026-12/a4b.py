"""A4：用反推的公式合成 3 倍 ETF，在重叠期与真实 ETF 比；换掉合成规则后 Exeter 的成绩。"""

from paths import ROB
import sys
from core import *
import pandas as pd

D = Data()
E = Engine(D)
idx = pd.DatetimeIndex(D.dates)
Y = ROB + '/dl/'
fr = (
    lambda s: pd.to_numeric(
        pd.read_csv(Y + 'fred/' + s + '.csv', index_col=0, parse_dates=True).iloc[:, 0], errors='coerce'
    )
    .dropna()
    .reindex(idx.union(pd.date_range('2004-01-01', '2026-12-21')), method='ffill')
    .reindex(idx)
    .values
)
j = D.sym.index
tb = fr('DTB3') / 100 / 252
F = lambda x, drag=0.0: 3 * D.ret[:, x] - 2 * tb - 0.0291 / 252 - drag / 252
sh = lambda m: '年化%.1f%% 回撤%.1f%% 夏普%.3f' % (m['cagr'] * 100, m['mdd'] * 100, m['sharpe'])
print('公式合成 vs 真实（2010-04 起）')
for s, b in (('TQQQ', D.q), ('SOXL', D.x)):
    real = D.ret[:, j(s)]
    syn = F(b)
    m = (idx >= '2010-04-01') & (real != 0)
    a, c = syn[m], real[m]
    d = np.log1p(a) - np.log1p(c)
    yr = pd.Series(d, idx[m]).groupby(idx[m].year).sum() * 100
    be = np.polyfit(D.ret[m, b], c, 1)[0]
    print(
        s,
        '日相关 %.4f 日差std %.1fbp 年化对数差(合成−真实) %+.2f%% 真实对指数的beta %.3f'
        % (np.corrcoef(a, c)[0, 1], (a - c).std() * 1e4, d.mean() * 25200, be),
        {k: round(v, 1) for k, v in yr.items()},
    )
print('基准', sh(E.run()))


def var(f):
    D2 = Data()
    f(D2)
    return Engine(D2).run()


def allsyn(D2, drag=0.0):
    for k, b in (('TQQQ', D.q), ('SYN_TQQQ', D.q), ('SOXL', D.x), ('SYN_SOXL', D.x)):
        D2.ret[:, j(k)] = np.where(np.abs(D.ret[:, b]) > 0, F(b, drag), D.ret[:, j(k)])


print('2010 后也全用公式合成', sh(var(allsyn)))
for dr in (0.02, 0.05, 0.10):

    def g(D2):
        for k in ('SYN_TQQQ', 'SYN_SOXL'):
            D2.ret[:, j(k)] = np.where(D2.ret[:, j(k)] != 0, D2.ret[:, j(k)] - dr / 252, 0)

    print(f'仅合成段每年多扣 {dr:.0%}', sh(var(g)))


def real(D2):
    D2.set_tools(synthetic=False)


print('只用真实 ETF（2010 前 2 倍）', sh(var(real)))


def lev2(D2):
    D2.set_tools(maxlev=2)


print('全程最多 2 倍 ETF', sh(var(lev2)))
m = E.run(start=D.idx['2010-03-23'])
print('只看 2010-03-23 以后（全真实 ETF）', sh(m))
R = E.run(full=True)
syn = np.array(['SYN' in D.sym[D.tool[i, R['sel'][i]]] if D.tool[i, R['sel'][i]] >= 0 else False for i in range(D.n)])
