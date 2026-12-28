# 杠杆 ETF 申赎信号与检验 A。口径见同目录 预注册.md。
# 用法: python3 信号.py <数据目录> <面板.csv: date,qqq> <输出目录>
# 数据目录里每只基金一个 <代码>.csv: date(YYYY-MM-DD),nav,shares
import sys, os, math
import numpy as np, pandas as pd

LONG = {'QLD': 2, 'TQQQ': 3, 'SSO': 2, 'UPRO': 3, 'DDM': 2, 'UDOW': 3, 'UWM': 2, 'URTY': 3, 'USD': 2}
SHORT = {'QID': -2, 'SQQQ': -3, 'SDS': -2, 'SPXU': -3, 'DXD': -2, 'SDOW': -3, 'TWM': -2, 'SRTY': -3, 'SSG': -2}
FUNDS = {**LONG, **SHORT}
RATIOS = [k for k in (2, 3, 4, 5, 6, 8, 10)] + [1 / k for k in (2, 3, 4, 5, 6, 8, 10)]

def adjust(d):
    """还原拆并：净值跳变而规模连续的那天，找最接近的整数比例。返回还原后的 nav, shares 和拆并记录。"""
    nav, sh = d['nav'].to_numpy(float), d['shares'].to_numpy(float); f = np.ones(len(d)); log = []
    for i in range(1, len(d)):
        rn, rs = nav[i] / nav[i - 1], sh[i] / sh[i - 1]
        if abs(math.log(rn)) < math.log(1.6) or abs(math.log(rn * rs)) > 0.45: continue
        k = min(RATIOS, key=lambda q: abs(math.log(rs / q)))   # 份额变成 k 倍 = 1 拆 k
        if abs(math.log(rs / k)) < 0.25: f[i] = k; log.append((d.index[i], k, rn, rs))
    c = np.cumprod(f)
    return pd.Series(nav * c, d.index), pd.Series(sh / c, d.index), log

def load(folder):
    N, S, logs = {}, {}, {}
    for s in FUNDS:
        p = os.path.join(folder, s + '.csv')
        if not os.path.exists(p): continue
        d = pd.read_csv(p, parse_dates=['date']).set_index('date').sort_index()
        d = d[(d.nav > 0) & (d.shares > 0)]
        N[s], S[s], logs[s] = adjust(d)
    return pd.DataFrame(N), pd.DataFrame(S), logs

def flow(N, S, idx):
    """每日有向净申赎 ÷ 前一天总绝对名义敞口"""
    N, S = N.reindex(idx).ffill(limit=3), S.reindex(idx).ffill(limit=3)
    L = pd.Series(FUNDS).reindex(N.columns).astype(float)
    inflow = S.diff() * N; aum = (S * N).shift(1)
    ok = inflow.notna() & aum.notna()
    return (inflow.where(ok) * L).sum(axis=1, min_count=1) / (aum.where(ok) * L.abs()).sum(axis=1, min_count=1)

def zscore(F, px, days=20, win=504, mn=252, control=True):
    """t 日的 z 只用到 t-1 日的份额与行情"""
    n = len(F); y = F.rolling(days).sum().to_numpy(); p = px.to_numpy()
    lag = lambda k: np.concatenate([np.full(k, np.nan), p[k:] / p[:-k] - 1])
    X = np.column_stack([np.ones(n), lag(20), lag(60)]) if control else np.ones((n, 1))
    good = np.isfinite(y) & np.isfinite(X).all(axis=1); out = np.full(n, np.nan)
    for t in range(1, n):
        u = t - 1
        if not good[u]: continue
        w = np.arange(max(0, u - win), u); w = w[good[w]]
        if len(w) < mn: continue
        b, *_ = np.linalg.lstsq(X[w], y[w], rcond=None); e = y[w] - X[w] @ b
        out[t] = (y[u] - X[u] @ b) / e.std(ddof=X.shape[1])
    return pd.Series(out, F.index)

def fwd(px, h=20):
    p = px.to_numpy(); n = len(p); r = np.full(n, np.nan)
    if n > h + 1: r[:n - h - 1] = p[h + 1:] / p[1:n - h] - 1
    return pd.Series(r, px.index)

def slope(x, y):
    m = np.isfinite(x) & np.isfinite(y); x, y = x[m], y[m]
    return np.cov(x, y, bias=True)[0, 1] / x.var()

def nw(x, y, lag=40):
    m = np.isfinite(x) & np.isfinite(y); x, y = x[m], y[m]; X = np.column_stack([np.ones(len(x)), x])
    b = np.linalg.solve(X.T @ X, X.T @ y); u = X * (y - X @ b)[:, None]; S = u.T @ u
    for k in range(1, lag + 1): G = u[k:].T @ u[:-k]; S += (1 - k / (lag + 1)) * (G + G.T)
    V = np.linalg.inv(X.T @ X); return b[1], b[1] / math.sqrt((V @ S @ V)[1, 1]), len(x)

def placebo(x, y):
    """x 在自身有值的区间内循环平移 3%–97%，返回真实斜率排名 p（越负越好）"""
    m = np.isfinite(x) & np.isfinite(y); x, y = x[m], y[m]; n = len(x); real = slope(x, y)
    ks = range(round(n * .03), round(n * .97) + 1); s = np.array([slope(np.roll(x, k), y) for k in ks])
    return real, (1 + (s <= real + 1e-15).sum()) / (len(s) + 1), len(s)

SPLIT = pd.Timestamp('2016-10-21'); A0, A1 = pd.Timestamp('2007-01-03'), pd.Timestamp('2026-10-22')
def testA(z, px, h=20, tag=''):
    y = fwd(px[px.index <= A1], h).reindex(z.index); span = (z.index >= A0) & (z.index <= A1)
    crisis = (z.index >= '2008-09-01') & (z.index <= '2009-06-30'); rows = {}
    for name, m in {'全样本': span, '前半': span & (z.index <= SPLIT), '后半': span & (z.index > SPLIT), '去掉金融危机': span & ~crisis}.items():
        x, yy = z[m].to_numpy(), y[m].to_numpy(); b, t, n = nw(x, yy, 2 * h); r, p, k = placebo(x, yy)
        rows[name] = dict(天数=n, 斜率=b * 100, NW_t=t, 错位p=p, 错位数=k)
    r = pd.DataFrame(rows).T; ok = (r['斜率'] < 0).all() and r.loc['全样本', '错位p'] <= .05 and r.loc['去掉金融危机', '错位p'] <= .05
    print(f'\n## 检验 A {tag}: ' + ('过' if ok else '不过')); print(r.to_string(float_format=lambda v: f'{v:.4f}')); return ok, r

if __name__ == '__main__':
    folder, panel, out = sys.argv[1:4]; os.makedirs(out, exist_ok=True)
    N, S, logs = load(folder); px = pd.read_csv(panel, parse_dates=['date']).set_index('date')['qqq']
    print('基金', {s: (str(N[s].first_valid_index())[:10], str(N[s].last_valid_index())[:10]) for s in N}); print('拆并', {s: [(str(a)[:10], round(k, 3)) for a, k, *_ in v] for s, v in logs.items() if v})
    F = flow(N, S, px.index); Z = {d: zscore(F, px, d) for d in range(16, 25)}
    pd.DataFrame(Z).to_csv(out + '/z.csv'); F.to_csv(out + '/F.csv')
    testA(Z[20], px, tag='主口径 z（20 日，扣掉涨跌）')
    testA(zscore(F, px, 20, control=False), px, tag='参考：不扣涨跌'); testA(zscore(F, px, 5), px, 5, tag='参考：5 日流入看 5 日')
