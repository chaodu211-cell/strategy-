"""B2：随机抽掉 10%/30%/50% 成分股，重算红/蓝/黄点，再过 Exeter。另测「新成员满 30 日才计入」的实时口径。"""

import sys, pickle, time
from upstream import *
import pandas as pd, multiprocessing as mp

M = pickle.load(open(W + '/members.pkl', 'rb'))
P = pickle.load(open(W + '/bw_full.pkl', 'rb'))
CL, DV, AC, SE = M['CL'], M['DV'], M['AC'], M['SE']
n, m = CL.shape
f32 = lambda a: a


def roll(a, w, fn):
    r = pd.DataFrame(a).rolling(w)
    return getattr(r, fn)().values


C2 = np.where(AC, CL, np.nan)  # best-weights 主引擎：只留在册日
MA20 = roll(C2, 20, 'mean')
ABV = C2 > MA20
MOK = ~np.isnan(MA20)
# TDC 用每只股票自己的完整历史算均线/高低点
FULLP = P['T']


def tdc_parts():
    import os

    B = W + '/bw/raw/'
    si = FULLP['tdc'].index
    X = np.full((len(si), m), np.nan)
    for j, t in enumerate(M['syms']):
        d = pd.read_csv(B + t + '.csv', header=None, names=['d', 'c', 'r', 'v'], usecols=[0, 1])
        s = pd.Series(pd.to_numeric(d.c, errors='coerce').values, pd.to_datetime(d.d, errors='coerce')).dropna()
        s = s[~s.index.duplicated()].sort_index()
        X[:, j] = s.reindex(si).values
    A = pd.DataFrame(AC, M['idx']).reindex(si).fillna(False).values.astype(bool)
    import sys as _s

    _s.path.insert(0, W + '/bw')
    import members as MB

    led = MB.load()
    A = np.c_[tuple(np.asarray(MB.active(led, t, si), bool) for t in M['syms'])]
    ok = ~np.isnan(X) & A
    ma = roll(X, 200, 'mean')
    lo = roll(X, 252, 'min')
    hi = roll(X, 252, 'max')
    return si, ok, (X > ma) & ok, (X <= lo) & ok, ((X / hi - 1) <= -0.2) & ok


def factors(keep, T):
    a = AC[:, keep]
    dv = np.where(a, DV[:, keep], np.nan)
    v = np.where(np.isfinite(dv) & (dv > 0), dv, 0.0)
    cnt = (v > 0).sum(1)
    tot = v.sum(1)
    k = np.maximum(1, np.ceil(0.10 * cnt)).astype(int)
    cs = np.cumsum(-np.sort(-v, axis=1), axis=1)
    share = np.where((cnt >= 20) & (tot > 0), cs[np.arange(n), k - 1] / np.where(tot > 0, tot, np.nan) * 100, np.nan)
    sd = np.stack(
        [
            np.where((~np.isnan(dv[:, SE[keep] == q])).any(1), np.nansum(dv[:, SE[keep] == q], 1), np.nan)
            for q in range(M['nsec'])
        ],
        1,
    )
    s = sd / np.nansum(sd, 1)[:, None]
    t2 = np.sort(np.where(np.isnan(s), -1, s), 1)[:, -2:].sum(1) * 100
    ma = ABV[:, keep].sum(1) / np.maximum(MOK[:, keep].sum(1), 1) * 100
    ma = np.where(MOK[:, keep].sum(1) > 0, ma, np.nan)
    si, ok, u, l, b = T
    c = np.maximum(ok[:, keep].sum(1), 1)
    return share, t2, ma, -u[:, keep].sum(1) / c * 100, l[:, keep].sum(1) / c * 100, b[:, keep].sum(1) / c * 100


def rp(x, w=1260, mp_=504):
    return (pd.Series(x).rolling(w, min_periods=mp_).rank(pct=True) * 100).values


def install(U, F):
    bw = U.bw
    bw.raw = dict(bw.raw, share=F[0], top2=F[1], ma20=F[2])
    bw.c.clear()
    U.c.clear()
    p = FULLP['pct']
    dmg = (rp(F[3]) + rp(F[4]) + rp(F[5])) / 3
    L = FULLP['legs']
    bw.tdc = (dmg + L['波动中枢'].values + L['趋势结构'].values) / 3


def work(a):
    q, seed, cnt = a
    D = Data()
    E = Engine(D)
    U = Up(D)
    T = tdc_parts()
    rng = np.random.default_rng([20261222, int(q * 100), seed])
    out = []
    base = {k: v.copy() for k, v in D.S.items()}
    if q == 0:
        install(U, factors(np.arange(m), T))
        S = U.signals()
        r = np.arange(D.n) >= D.start
        r[D.sig_end + 1 :] = False
        print(
            '不抽股自检：与面板不同的天数',
            {k: int((S[k] != D.S[k])[r].sum()) for k in ('red', 'red_ad', 'blue', 'yellow', 'tri')},
            flush=True,
        )
        return q, [[0]]
    for _ in range(cnt):
        keep = np.sort(rng.choice(m, int(round(m * (1 - q))), replace=False))
        install(U, factors(keep, T))
        S = U.signals()
        j = pd.Series(U.bw.tdc, U.bw.tidx).reindex(pd.DatetimeIndex(D.dates)).values
        S['tdc'] = np.where(np.isnan(j), D.tdc, j)
        r = slice(D.start, D.sig_end + 1)
        x = E.run(S=S)
        out.append(
            [float(x[k]) for k in ('cagr', 'mdd', 'sharpe')]
            + [int((S[k] != base[k])[r].sum()) for k in ('red', 'red_ad', 'blue', 'yellow', 'tri')]
        )
    return q, out


if __name__ == '__main__':
    work((0, 0, 0))
    R = {}
    with mp.Pool(3) as pool:
        for q, o in pool.imap(work, [(q, s, 17) for q in (0.1, 0.3, 0.5) for s in range(3)]):
            R.setdefault(q, []).extend(o)
    for q in sorted(R):
        a = np.array(R[q])
        print(
            f'抽掉 {q:.0%} 成分股 n={len(a)} 夏普中位 {np.median(a[:,2]):.3f} 5%~95% {np.quantile(a[:,2],.05):.3f}~{np.quantile(a[:,2],.95):.3f} | 回撤中位 {np.median(a[:,1]):.1%} 最差 {a[:,1].min():.1%} | 信号变动天数中位 红{np.median(a[:,3]):.0f} 空心红{np.median(a[:,4]):.0f} 蓝{np.median(a[:,5]):.0f} 黄{np.median(a[:,6]):.0f} 三角{np.median(a[:,7]):.0f}'
        )
    json.dump({str(k): v for k, v in R.items()}, open(W + '/members_drop.json', 'w'))
