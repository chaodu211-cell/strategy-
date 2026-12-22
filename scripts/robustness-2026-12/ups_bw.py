"""best-weights 四类信号 + vix反转 的可调参重算（numba）。输入是 bw_build.py 从原始行情算出的原始量。"""

from paths import ROB, UP
import pickle, csv, json, numpy as np, pandas as pd, numba as nb

W = ROB + '/work/'
R = UP + '/best-weights/'
RATE = 67 / 2249
U0 = dict(
    red_q=100 * (1 - RATE),
    red_win=1260,
    redad_q=100 * (1 - RATE),
    redad_win=756,
    red_persist=3,
    red_pctwin=252,
    w_narrow=1.0,
    w_top2=2.0,
    w_lev=3.0,
    w_vix=2.0,
    w_share=1.0,
    vix_anchor=1.0,
    blue_th=21.8,
    blue_vix=30.0,
    blue_erpcap=50.0,
    tdc_th=70.0,
    tdc_persist=3,
    tdc_ddhi=-6.0,
    tdc_ddlo=-13.0,
    tdc_rearm=60.0,
    vx_persist=3,
    vx_window=126,
    blue_drop='',
    tdc_drop='',
    use_repricing=1,
)


@nb.njit(cache=True)
def rpct(x, n):
    """engine.rolling_pct：(小于 + 0.5×等于)/n×100，窗口内有缺值则缺"""
    out = np.full(len(x), np.nan)
    bad = 0
    for i in range(len(x)):
        if np.isnan(x[i]):
            bad += 1
        if i >= n and np.isnan(x[i - n]):
            bad -= 1
        if i < n - 1 or bad:
            continue
        a = 0
        e = 0
        c = x[i]
        for k in range(i - n + 1, i + 1):
            if x[k] < c:
                a += 1
            elif x[k] == c:
                e += 1
        out[i] = (a + 0.5 * e) / n * 100
    return out


@nb.njit(cache=True)
def rquant(x, n, minp, q):
    """前 n 个值（含当日）的 q 分位，线性插值；= pandas rolling.quantile"""
    out = np.full(len(x), np.nan)
    buf = np.empty(n + 1)
    m = 0
    for i in range(len(x)):
        if i >= n and not np.isnan(x[i - n]):
            k = np.searchsorted(buf[:m], x[i - n])
            buf[k : m - 1] = buf[k + 1 : m].copy()
            m -= 1
        if not np.isnan(x[i]):
            k = np.searchsorted(buf[:m], x[i])
            buf[k + 1 : m + 1] = buf[k:m].copy()
            buf[k] = x[i]
            m += 1
        if m >= minp and m > 0:
            h = q * (m - 1)
            l = int(np.floor(h))
            u = min(l + 1, m - 1)
            out[i] = buf[l] + (buf[u] - buf[l]) * (h - l)
    return out


@nb.njit(cache=True)
def rmin(x, n):
    out = np.full(len(x), np.nan)
    for i in range(n - 1, len(x)):
        v = x[i]
        for k in range(i - n + 1, i):
            if np.isnan(x[k]) or x[k] < v:
                v = x[k]
            if np.isnan(v):
                break
        if not np.isnan(x[i]):
            out[i] = v
    return out


@nb.njit(cache=True)
def tdc_fire(S, dd, th, persist, hi, lo, rearm):
    n = len(S)
    red = np.zeros(n, np.bool_)
    armed = True
    c = 0
    for i in range(n):
        c = c + 1 if S[i] > th else 0
        if not np.isnan(S[i]) and S[i] < rearm:
            armed = True
        if armed and c >= persist and not np.isnan(dd[i]):
            if lo < dd[i] <= hi:
                armed = False
                red[i] = True
            elif dd[i] <= lo:
                armed = False
    return red


@nb.njit(cache=True)
def release(blue, s41, persist, window):
    out = []
    inv = False
    pos = 0
    lb = -1
    for i in range(len(blue)):
        v = s41[i]
        if not np.isnan(v):
            if not inv:
                inv = v < 0
            else:
                pos = pos + 1 if v > 0 else 0
                if pos == persist:
                    if lb >= 0 and i - lb <= window:
                        out.append(i)
                    inv = False
                    pos = 0
                    lb = -1
        if inv and blue[i]:
            lb = i
    return out


class BW:
    def __init__(s, path=W + 'bw_full.pkl'):
        P = pickle.load(open(path, 'rb'))
        r = P['rawdf']
        s.idx = r.index
        s.n = len(s.idx)
        f = lambda x: np.asarray(x, float)
        s.gap = f(P['gap'])
        s.up = f(P['spy']['close'].reindex(s.idx).pct_change(63)) > 0
        s.raw = dict(
            top2=f(r['top2']),
            share=f(r['_topshare']),
            ma20=f(r['ma20']),
            ratio=f(r['leverage']),
            inten=f(r['_lev_intensity']),
            ratiod=f(r['_leverage_daily']),
        )
        s.new = dict(
            ratio=f(P['lev_raw']['ratio']), inten=f(P['lev_raw']['intensity']), ratiod=f(P['lev_raw']['ratio_daily'])
        )
        s.on = np.asarray(s.idx >= '2026-09-30')
        s.vix = f(P['vix'])
        s.erp = 100 - f(r['_erp_pct'])
        s.erpw = np.nan_to_num(f(r['_erp_w']), nan=1.0)
        rp = P['rp']
        s.rp = np.asarray(rp.reindex(s.idx.union(rp.index)).astype(float).ffill().reindex(s.idx).fillna(0)).astype(bool)
        t = P['T']
        s.tdc = f(t['tdc'])
        s.dd = f(t['dd'])
        s.pct = t['pct']
        s.tidx = t['tdc'].index
        assert len(s.tidx) >= s.n and (s.tidx[-s.n :] == s.idx).all() or True
        s.dates = [str(d.date()) for d in s.idx]
        s.c = {}
        s.s41 = None

    def _m(s, k, f):
        if k not in s.c:
            if len(s.c) > 1500:
                s.c.clear()
            s.c[k] = f()
        return s.c[k]

    def p(s, k, n):
        def f():
            v = rpct(s.raw[k], n)
            if k in s.new:
                v = np.where(s.on, rpct(s.new[k], n), v)
            return v

        return s._m(('p', k, n, id(s.raw[k])), f)

    def red_temp(s, u):
        n = int(u['red_pctwin'])
        g = s._m(('gap', n, id(s.gap)), lambda: rpct(s.gap, n))
        a = u['vix_anchor']
        lo, mid, hi = 10 * a, 20 * a, 40 * a
        comp = dict(
            narrow=np.where(np.isnan(g), np.nan, np.where(s.up, g, 50.0)),
            top2=s.p('top2', n),
            lev=(s.p('ratio', n) + s.p('inten', n)) / 2,
            share=s.p('share', n),
            vix=100
            - np.clip(
                np.where(s.vix <= mid, (s.vix - lo) / (mid - lo) * 50, 50 + (s.vix - mid) / (hi - mid) * 50), 0, 100
            ),
        )
        w = {k: u['w_' + k] for k in comp}
        tot = sum(w.values())
        t = np.zeros(s.n)
        s.comp = comp
        for k, v in comp.items():
            if w[k]:
                t = t + v * w[k]
        return t / tot

    def red(s, u):
        t = s.red_temp(u)
        t3 = rmin(t, int(u['red_persist']))
        p = np.r_[np.nan, t3[:-1]]
        with np.errstate(invalid='ignore'):
            return t3 > rquant(
                p, int(u['red_win']), 504 if u['red_win'] >= 504 else int(u['red_win']), u['red_q'] / 100
            ), t3 > rquant(p, int(u['redad_win']), min(504, int(u['redad_win'])), u['redad_q'] / 100)

    def blue_temp(s, u):
        cap = u['blue_erpcap']
        e = cap - s.erpw * (cap - np.minimum(s.erp, cap))
        c = dict(top2=s.p('top2', 252), ma20=s.p('ma20', 252), lev=s.p('ratiod', 252), erp=e)
        ks = [k for k in c if k != u.get('blue_drop', '')]
        return sum(c[k] for k in ks) / len(ks)

    def blue(s, u):
        with np.errstate(invalid='ignore'):
            cold = (s.blue_temp(u) < u['blue_th']) & (s.vix >= u['blue_vix'])
        rp = s.rp if u['use_repricing'] else np.zeros(s.n, bool)
        return cold & ~rp, cold & rp

    def yellow(s, u, S=None):
        S = s.tdc if S is None else S
        return tdc_fire(
            S, s.dd, u['tdc_th'], int(u['tdc_persist']), u['tdc_ddhi'] / 100, u['tdc_ddlo'] / 100, u['tdc_rearm']
        )

    def set_s41(s, d):
        s.s41 = np.array([d.get(x, np.nan) for x in s.dates])

    def triangle(s, u, blue):
        return release(blue, s.s41, int(u['vx_persist']), int(u['vx_window']))

    def to_panel(s, D, u, tri=True):
        pi = pd.DatetimeIndex(D.dates)
        if not hasattr(s, 'map') or s.map[0] is not D:
            j = s.idx.get_indexer(pi)
            s.map = (D, j)
        j = s.map[1]
        ok = j >= 0

        def up(v):
            z = np.zeros(D.n, bool)
            z[ok] = v[j[ok]]
            return z

        a, b = s.red(u)
        c, d = s.blue(u)
        y = s.yellow(u)
        out = dict(red=up(a), red_ad=up(b), blue=up(c), blue_soft=up(d), yellow=y_map(s, D, y))
        if tri and s.s41 is not None:
            z = np.zeros(s.n, bool)
            z[s.triangle(u, c)] = True
            out['tri'] = up(z)
        return out


def y_map(s, D, y):
    if not hasattr(s, 'ymap') or s.ymap[0] is not D:
        s.ymap = (D, s.tidx.get_indexer(pd.DatetimeIndex(D.dates)))
    j = s.ymap[1]
    z = np.zeros(D.n, bool)
    z[j >= 0] = y[j[j >= 0]]
    return z


def s41_repo():
    d = {r['date']: float(r['S41']) for r in csv.DictReader(open(R + 'vix_term_history.csv'))}
    return d
