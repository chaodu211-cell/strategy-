"""上游重算：CCC 利差、BB、GFSI 规则、盈利修正零点、长债。只用各仓库的原始数据，参数外露。"""

from paths import ROB, UP
import csv, json, os
import numpy as np, pandas as pd
import numba as nb

R = UP + '/'
U0 = dict(
    ccc_pct=95,
    ccc_pctwin=252,
    ccc_mascale=1.0,
    ccc_near=5,
    ccc_cool=63,
    bb_ma=200,
    bb_rel=10,
    bb_slope=3,
    ccc_lag=1,
    gf_p=80,
    gf_r=8,
    gf_look=10,
    gf_ma=200,
    gf_slope=20,
    gf_cool=60,
    gf_restart=1,
    gf_filter=1,
    rz_n=8,
    rz_x=13,
    rz_h=0.0,
    rz_needneg=1,
    rz_delay=0,
)


def ser(p):
    d = pd.read_csv(p, index_col=0, parse_dates=True).iloc[:, 0]
    return pd.to_numeric(d, errors='coerce').dropna()


@nb.njit(cache=True)
def rpct_incl(x, n):
    """含当日的过去 n 个值里 ≤ 当日的占比 ×100"""
    out = np.full(len(x), np.nan)
    for i in range(n - 1, len(x)):
        c = 0
        ok = True
        for k in range(i - n + 1, i + 1):
            if np.isnan(x[k]):
                ok = False
                break
            if x[k] <= x[i]:
                c += 1
        if ok:
            out[i] = c * 100.0 / n
    return out


def cooled(f, c):
    out = np.zeros(len(f), bool)
    last = -(10**9)
    for i in np.flatnonzero(f):
        if i - last > c:
            out[i] = True
        last = i
    return out


class Credit:
    """CCC：纳指交易日历；面板 t 行用前 lag 个纳指交易日的读数"""

    def __init__(s, series=None, nas=None):
        s.ccc = ser(R + 'ccc-spread/data/ccc_oas.csv') if series is None else series
        s.nas = ser(R + 'ccc-spread/data/nasdaq.csv') if nas is None else nas
        d = s.nas.index
        j = s.ccc.index.searchsorted(d, side='right') - 1
        v = np.full(len(d), np.nan)
        ok = j >= 0
        gap = np.full(len(d), 99)
        gap[ok] = (d[ok] - s.ccc.index[j[ok]]).days
        ok &= gap <= 7
        v[ok] = s.ccc.values[j[ok]]
        s.dates = d
        s.S = v
        s.N = s.nas.values
        hi = pd.Series(s.N).rolling(252, min_periods=126).max().values
        s.dd = s.N / hi - 1
        s.pc = {}

    def flags(s, u):
        k = int(u['ccc_pctwin'])
        if k not in s.pc:
            s.pc[k] = rpct_incl(s.S, k)
        ws = [int(round(w * u['ccc_mascale'])) for w in (180, 190, 200, 210, 220)]
        P = pd.Series(s.S)
        ma = np.mean([P.rolling(w).mean().values for w in ws], axis=0)
        a = s.S > ma
        pa = np.r_[False, s.S[:-1] <= ma[:-1]]
        with np.errstate(invalid='ignore'):
            raw = a & pa & (s.dd >= -u['ccc_near'] / 100) & ~np.isnan(ma)
        return dict(
            top=cooled(raw, int(u['ccc_cool'])),
            stress=np.nan_to_num(s.pc[k], nan=-1) >= u['ccc_pct'],
            above=np.nan_to_num(a, nan=0).astype(bool) & ~np.isnan(ma),
        )

    def to_panel(s, D, u):
        f = s.flags(u)
        pd_ = pd.DatetimeIndex(D.dates)
        j = s.dates.searchsorted(pd_, side='left') - int(u['ccc_lag'])  # 前 lag 个纳指交易日
        ok = (j >= 0) & (j < len(s.dates))
        out = {}
        for k, v in f.items():
            z = np.zeros(D.n, bool)
            z[ok] = v[j[ok]]
            out[k] = z
        return out


class Gfsi:
    """用 GFSI 仓库发布的当时可得 3 年分位（整数%）+ 纳指收盘，重放 calibrate_two_sided.bottom_signals"""

    def __init__(s):
        d = pd.read_csv(R + 'GFSI/output/web/daily.csv', index_col=0, parse_dates=True)
        y = pd.read_csv(ROB + '/dl/yahoo/IXIC.csv', index_col=0, parse_dates=True).adj
        y = y[(y.index >= '2000-01-03') & (y.index <= d.index[-1])]
        s.idx = y.index
        s.px = y
        s.pct = d.pct3y.astype(float).reindex(y.index).ffill(limit=3)
        s.daily = d
        s.pub = pd.read_csv(R + 'GFSI/output/web/signals.csv', parse_dates=['date'])

    def bottoms(s, u, p=None, pct=None):
        p = u['gf_p'] if p is None else p
        q = s.pct if pct is None else pct
        pm = q.rolling(int(u['gf_look']), min_periods=min(5, int(u['gf_look']))).max()
        ret = s.px.pct_change(20) * 100
        n = int(u['gf_ma'])
        ma = s.px.rolling(n, min_periods=int(n * 0.75)).mean()
        sl = ma / ma.shift(int(u['gf_slope'])) - 1
        c = ((pm >= p) & (ret <= -u['gf_r'])).fillna(False).values
        out = []
        last = -(10**9)
        for i in range(len(c)):
            if c[i] and i - last > u['gf_cool']:
                out.append(i)
                last = i
        return [i for i in out if (not u['gf_filter']) or sl.iloc[i] >= 0]

    def events(s, u, first='2010-01-01', pct=None):
        b = s.bottoms(u, pct=pct)
        r = []
        if u['gf_restart'] and u['gf_p'] < 85:
            r = [i for i in s.bottoms(u, 85, pct) if all(abs(i - k) > 5 for k in b)]
        f = pd.Timestamp(first)
        return [s.idx[i] for i in b if s.idx[i] >= f], [s.idx[i] for i in r if s.idx[i] >= f]

    def to_panel(s, D, u, **k):
        b, r = s.events(u, **k)
        z = np.zeros(D.n, bool)
        pi = pd.DatetimeIndex(D.dates)
        for d in b + r:
            i = pi.searchsorted(d)
            if i < D.n:
                z[i] = True
        return z


class Revision:
    """盈利修正：从周报的远期 EPS 重算 实时口径 x13/a8（复用仓库的 guard 与 time_roll 定义）"""

    def __init__(s):
        w = pd.read_csv(R + 'earnings-revision/_weekly_rt.csv', index_col=0, parse_dates=True)
        s.w = w
        import sys

        sys.path.insert(0, R + 'earnings-revision')
        import analyze

        s.an = analyze

    def series(s, x, n):
        w = s.w
        an = s.an
        lf = np.log(w.eps_final)
        g, _ = an.next_growth(w.index)
        roll = an.time_roll(w.index, g).rolling(x).sum()
        rf = lf.diff(x)
        rr = (np.log(w.eps_raw) - lf.shift(x)).where(w.ok)
        ef = rf - roll
        e = rr - roll
        m = an.baseline(rf)
        exf = rf - m
        ex = rr - m
        first = e.dropna().index[0] if e.notna().any() else w.index[-1]
        x_ = pd.concat([ex[ex.index < first], e[e.index >= first]])
        a = pd.concat([(ex - exf.shift(n))[ex.index < first], (e - ef.shift(n))[e.index >= first]])
        return x_.round(6) * 100, a.round(6) * 100

    def events(s, u, weekly=None):
        if weekly is None:
            x, a = s.series(int(u['rz_x']), int(u['rz_n']))
            it = list(zip(x.index, x.values, a.values))
        else:
            it = [
                (pd.Timestamp(r[0]), np.nan if r[1] is None else r[1], np.nan if r[2] is None else r[2]) for r in weekly
            ]
        prev = 0
        out = []
        h = u['rz_h']
        for d, xv, av in it:
            sg = 0 if np.isnan(av) else (1 if av > h else -1 if av < -h else 0)
            if sg > 0 and prev < 0 and not np.isnan(xv) and (xv < 0 or not u['rz_needneg']):
                out.append(d + pd.Timedelta(weeks=int(u['rz_delay'])))
            if sg:
                prev = sg
        return [str(d.date()) for d in out]
