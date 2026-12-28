# 检验 B：照论文思路按月复现投机情绪指数，看次月收益。用法: python3 论文指数.py <基金目录> <面板.csv>
# 口径（按搜索摘录理解，没读到全文）：六只首批基金月末份额的环比变化率，做多之和减做空之和。
import sys, os, importlib.util, numpy as np, pandas as pd
here = os.path.dirname(os.path.abspath(__file__)); sp = importlib.util.spec_from_file_location('sig', here + '/信号.py'); m = importlib.util.module_from_spec(sp); sp.loader.exec_module(m)
N, S, _ = m.load(sys.argv[1]); qqq = pd.read_csv(sys.argv[2], index_col=0, parse_dates=True)['qqq']
spy = (1 + N['SSO'].pct_change() / 2).cumprod()   # 标普用 SSO 净值日收益的一半近似
M = S.resample('ME').last().pct_change(); ssi = M[['QLD', 'SSO', 'DDM']].sum(axis=1, min_count=3) - M[['QID', 'SDS', 'DXD']].sum(axis=1, min_count=3)
R = pd.DataFrame({'QQQ': qqq.resample('ME').last().pct_change(), '标普(近似)': spy.resample('ME').last().pct_change()})[:'2026-10']
ssi = ssi['2006-10':'2026-10']; print('月数', ssi.notna().sum(), '与当月 QQQ 相关', round(ssi.corr(R['QQQ']), 2))
segs = {'全部': ('2006-10', '2026-09'), '2019 年底以前': ('2006-10', '2019-12'), '2020 年以后(样本外)': ('2020-01', '2026-09'), '以前,去掉 2008-09 至 2009-06': None}
for a in R:
    for name, g in segs.items():
        x, y = ssi.copy(), R[a].shift(-1)
        if g is None: x = x['2006-10':'2019-12']; x = x[(x.index < '2008-09-01') | (x.index > '2009-06-30')]
        else: x = x[g[0]:g[1]]
        x = (x - x.mean()) / x.std(); y = y.reindex(x.index); k = x.notna() & y.notna(); b, t, n = m.nw(x[k].to_numpy(), y[k].to_numpy(), 3); r, p, _ = m.placebo(x[k].to_numpy(), y[k].to_numpy())
        print(f'{a:8} {name:22} {n:4} 月  一个标准差后次月 {b*100:+.2f}%  t={t:+.2f}  错位p={p:.3f}  秩相关 {x[k].rank().corr(y[k].rank()):+.2f}')
