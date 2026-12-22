"""Exeter 的独立实现（numba）。按 README / 引擎规则重写，不调用网站引擎；全部参数外露，便于扰动。
目标在 t 行收盘后确定（CCC 用前一交易日的观测），t+1 行收盘成交。"""

from paths import ROB
import json, os
import numpy as np, numba as nb

W = ROB + '/work'

# 规则编号：0红 1空心红 2蓝 3黄 4见顶 5压力 6高于线 7三角 8GFSI；同优先级时的先后次序见 TIE
NAMES = ['red', 'red_ad', 'blue', 'yellow', 'ccc_top', 'ccc_stress', 'ccc_above', 'triangle', 'gfsi']
TIE = np.array([0, 1, 2, 4, 5, 7, 8, 2.5, 2.6])

BASE = dict(
    red_days=30,
    red_ad_days=30,
    blue_value=3.0,
    blue_window=40,
    blue_steps=10,
    yel_tdc=60.0,
    yel_repair=3.0,
    top_value=0.7,
    top_days=63,
    stress_value=0.25,
    above_value=0.5,
    tri_value=4.0,
    tri_days=34,
    gfsi_value=4.0,
    gfsi_days=53,
    base_exp=3.0,
    band=0.25,
    cap_win=10,
    cap_budget=0.5,
    cap_max=3.0,
    rel_ma=10,
    mom_scale=1.0,
    mom_skip=21,
    weak_short=21,
    weak_long=63,
    gate_scale=1.0,
    rz_days=63,
    bond_lb=126,
    bond_lag=1,
    bond_on=50,
    bond_off=40,
    # 开关
    on_red=1,
    on_red_ad=1,
    on_blue=1,
    on_yellow=1,
    on_top=1,
    on_stress=1,
    on_above=1,
    on_tri=1,
    on_gfsi=1,
    on_gate=1,
    on_rz=1,
    on_cap=1,
    on_release=1,
    on_bbconf=1,
    on_gfsi_above=1,
    on_blue_capcmp=1,
    on_blue_cmp=1,
    on_mom=1,
    on_weak=1,
    on_bond=1,
    on_vote=1,
    only_asset=-1,
    # 优化候选用，默认关：封顶随时生效 1=抄底仓位 2=全部多头 3=抄底以外的多头；网站现成的回撤闸
    cap_mode=0,
    dd_gate=0,
    dd_trig=0.2,
    dd_rec=0.1,
    # 执行
    cost_mult=1.0,
    fin_rate=0.05,
    delay=0,
    max_weight=99.0,
)
PRI = dict(red=99, red_ad=99, blue=95, yellow=95, ccc_top=60, ccc_stress=90, ccc_above=80, triangle=99, gfsi=94)


class Data:
    """面板 + 原始事件序列 → 数组。"""

    def __init__(s, path=None):
        d = json.load(open(path or os.path.join(W, 'src.json')))
        s.raw = d
        s.dates = np.array(d['dates'], dtype='datetime64[D]')
        s.n = n = len(s.dates)
        s.sym = [x['symbol'] for x in d['symbols']]
        s.lev = np.array([x['leverage'] for x in d['symbols']], float)
        s.syn = np.array([x['synthetic'] for x in d['symbols']])
        s.und = [x['underlying'] for x in d['symbols']]
        s.ret = np.array([[np.nan if v is None else v for v in r] for r in d['returns']], float)
        s.cost = np.array([[np.nan if v is None else v for v in r] for r in d['costs']], float)
        s.trad = np.array(d['tradable'], int)
        sig = np.array([x or 0 for x in d['signals']], int)
        bit = lambda k: ((sig >> k) & 1).astype(bool)
        s.S = dict(
            red=bit(0),
            red_ad=bit(1),
            blue=bit(2),
            blue_soft=bit(3),
            yellow=bit(4),
            top=bit(5),
            bot=bit(6),
            stress=bit(7),
            above=bit(8),
        )
        s.tdc = np.array([np.nan if v is None else v for v in d['tdc']], float)
        s.dd52 = np.array([np.nan if v is None else v for v in d['dd52']], float)
        idx = {str(x): i for i, x in enumerate(s.dates)}
        s.idx = idx
        s.S['tri'] = np.zeros(n, bool)
        s.S['gfsi'] = np.zeros(n, bool)
        for k in d['vix']['events']:
            if k in idx:
                s.S['tri'][idx[k]] = True
        for k in list(d['gfsi']['events']) + list(d['gfsi'].get('restarts', {})):
            if k in idx:
                s.S['gfsi'][idx[k]] = True
        s.obs = [None if r is None else r[5] for r in d['readings']]  # CCC 观测日
        s.sig_end = idx[d['signalThrough']] if d.get('signalThrough') in idx else n - 1
        s.start = int(np.searchsorted(s.dates, np.datetime64('2007-01-03')))
        s.days = np.r_[0, np.diff(s.dates).astype(int)].astype(float)
        dg = d['dgs30']
        s.dgs = np.array([np.nan if dg.get(str(x)) is None else dg[str(x)] for x in s.dates], float)
        m = s.dates.astype('datetime64[M]').astype(int)
        s.mstart = np.r_[True, m[1:] != m[:-1]]
        wk = (s.dates.astype(int) + 3) // 7
        s.wstart = np.r_[True, wk[1:] != wk[:-1]]  # 1970-01-01 是周四，+3 使周一为界
        s.q, s.x, s.b = s.sym.index('QQQ'), s.sym.index('SOXX'), s.sym.index('BIL')
        s.bb = d['bb']
        s.rz = d['rzWeekly']
        s.set_prices(s.ret[:, s.q], s.ret[:, s.x], s.ret[:, s.b])
        s.set_tools()
        s.bbconf, s.bbfall = s.bb_state()
        s.rzwin = s.rz_state(d['rzEvents'], 63)

    def set_prices(s, rq, rx, rb):
        c = lambda r: np.cumprod(1 + np.r_[0, np.nan_to_num(r[1:])])
        s.rq, s.rx, s.rb = rq, rx, rb
        s.PQ, s.PX, s.PB = c(rq), c(rx), c(rb)

    def set_tools(s, synthetic=True, maxlev=3):
        """每天、每个标的能买到的最高倍数工具（真实优先于合成）→ 列号"""
        s.tool = np.full((s.n, 2), -1)
        for u, name in enumerate(['QQQ', 'SOXX']):
            c = [
                j
                for j in range(len(s.sym))
                if s.und[j] == name and 0 < s.lev[j] <= maxlev and (synthetic or not s.syn[j])
            ]
            c.sort(key=lambda j: (-s.lev[j], s.syn[j], j))
            for j in reversed(c):
                s.tool[((s.trad >> j) & 1) == 1, u] = j

    def bb_state(s, ma=200, rel=10, slope=3, series=None):
        obs = series or s.bb
        ks = np.array(sorted(obs), dtype='datetime64[D]')
        vs = np.array([obs[str(k)] for k in ks], float)
        v = np.full(s.n, np.nan)
        for t, o in enumerate(s.obs):
            if o is None:
                continue
            j = np.searchsorted(ks, np.datetime64(o), 'right') - 1
            if j >= 0 and (np.datetime64(o) - ks[j]).astype(int) <= 7:
                v[t] = vs[j]
        s.bbv = v
        a, b = rmean(v, ma), rmean(v, rel)
        p = np.r_[np.full(slope, np.nan), b[:-slope]]
        with np.errstate(invalid='ignore'):
            return np.where(np.isnan(a), True, v > a + 1e-12), (v < b - 1e-12) & (b < p - 1e-12)

    def rz_state(s, events, days):
        w = np.zeros(s.n, bool)
        for e in events:
            i = np.searchsorted(s.dates, np.datetime64(e), 'right')
            w[i : i + days] = True
        return w


def rmean(v, n):
    out = np.full(len(v), np.nan)
    for i in range(n - 1, len(v)):
        w = v[i - n + 1 : i + 1]
        out[i] = np.nan if np.isnan(w).any() else round(float(np.mean(w)), 12)
    return out


@nb.njit(cache=True)
def _gate(P, CR, me, n, trend, slope, ma, months, mom):
    S = np.zeros(n + 1)
    for i in range(n):
        S[i + 1] = S[i] + P[i]
    out = np.ones(n)
    j = -1
    for t in range(n):
        while j + 1 < len(me) and me[j + 1] <= t - 1:
            j += 1
        a = 0
        for k in trend:
            for l in slope:
                if t - l >= k - 1:
                    m = (S[t + 1] - S[t + 1 - k]) / k
                    q = (S[t - l + 1] - S[t - l + 1 - k]) / k
                    if P[t] / m < 1 - 1e-12 and m / q < 1 - 1e-12:
                        a += 1
        b = 0
        for k in ma:
            if t >= k - 1 and P[t] / ((S[t + 1] - S[t + 1 - k]) / k) < 1 - 1e-12:
                b += 1
        c = 0
        for k in months:
            if j >= k - 1:
                m = 0.0
                for i in range(j - k + 1, j + 1):
                    m += P[me[i]]
                if P[me[j]] / (m / k) < 1 - 1e-12:
                    c += 1
        d = 0
        for k in mom:
            if j >= k and (P[me[j]] / P[me[j - k]]) / (CR[me[j]] / CR[me[j - k]]) < 1 - 1e-12:
                d += 1
        nt = len(trend) * len(slope)
        out[t] = (
            (nt - a) / nt + (len(ma) - b) / len(ma) + (len(months) - c) / len(months) + (len(mom) - d) / len(mom)
        ) / 4
    return out


@nb.njit(cache=True)
def _momentum(PQ, PX, dgs, mstart, wstart, n, lbs, lb0, skip, ws, wl, blb, blag, bon, boff, on_weak, on_bond):
    """0 = QQQ，1 = SOXX"""
    sel = np.zeros(n, np.int64)
    month = 0
    cur = 0
    lock = False
    bond = False
    for t in range(n):
        if mstart[t]:
            lock = False
            if t >= lb0:
                e = t - skip
                v = 0
                c = 0
                for lb in lbs:
                    if t < lb:
                        continue
                    c += 1
                    if PX[e] / PX[t - lb] > PQ[e] / PQ[t - lb]:
                        v += 1
                if 2 * v > c:
                    month = 1
                if 2 * v < c:
                    month = 0
        was = bond
        if on_bond:
            if t - blag - blb >= 0:
                x = dgs[t - blag] - dgs[t - blag - blb]
                if not np.isnan(x):
                    bond = x >= (boff if was else bon)
        else:
            bond = False
        if on_weak and month == 1:
            if mstart[t] or (cur == 1 and wstart[t]) or (was and not bond and not lock):
                a = (PX[t] / PX[t - ws]) / (PQ[t] / PQ[t - ws]) - 1 if t >= ws else 0.0
                b = (PX[t] / PX[t - wl]) / (PQ[t] / PQ[t - wl]) - 1 if t >= wl else 0.0
                lock = a < 0 and b < 0
        cur = 1 if (month == 1 and not lock and not bond) else 0
        sel[t] = cur
    return sel


@nb.njit(cache=True)
def _vol(r, n, w):
    out = np.full(n, np.nan)
    for t in range(w - 1, n):
        m = 0.0
        for i in range(t - w + 1, t + 1):
            m += r[i]
        m /= w
        s = 0.0
        for i in range(t - w + 1, t + 1):
            s += (r[i] - m) ** 2
        out[t] = np.sqrt(s / (w - 1)) * np.sqrt(252)
    return out


@nb.njit(cache=True)
def _targets(
    n,
    red,
    redad,
    blue,
    yel,
    top,
    stress,
    above_raw,
    conf,
    fall,
    tri,
    gf,
    tdc,
    dd52,
    mult,
    rz,
    sel,
    cap,
    aboveMA,
    levmax,
    pri,
    tie,
    on,
    v,
    days,
    blue_win,
    blue_steps,
    yel_tdc,
    yel_rep,
    base,
    f_bbconf,
    f_cap,
    f_rel,
    f_gfab,
    f_capcmp,
    f_cmp,
    f_gate,
    maxw,
    cap_mode,
    dd_gate,
    dd_trig,
    dd_rec,
    rtool,
):
    """→ 目标敞口、赢家、抄底信号日（-1 无）、封顶是否生效"""
    exp = np.zeros(n)
    win = np.full(n, -1)
    src = np.full(n, -1)
    capped = np.zeros(n, np.int8)
    last = np.full(9, -(10**9))
    lock = False
    raw = np.zeros(9)
    act = np.zeros(9, np.bool_)
    ref = peak = 1.0
    brake = False
    for t in range(n):
        if dd_gate:
            if t > 0 and levmax[t - 1] > 0:
                ref *= 1 + exp[t - 1] / levmax[t - 1] * rtool[t]
            peak = max(peak, ref)
            if ref / peak - 1 <= -dd_trig + 1e-12:
                brake = True
            elif ref / peak - 1 >= -dd_rec - 1e-12:
                brake = False
        ab = above_raw[t] and (conf[t] or not f_bbconf)
        fl = (red[t], redad[t], blue[t], yel[t], top[t], stress[t], ab, tri[t], gf[t])
        for i in range(9):
            if fl[i] and on[i]:
                last[i] = t
        if not on[3]:
            lock = False
        elif yel[t]:
            lock = True
        elif lock:
            if (
                blue[t]
                or (not np.isnan(tdc[t]) and tdc[t] < yel_tdc)
                or (not np.isnan(dd52[t]) and dd52[t] >= -yel_rep / 100)
            ):
                lock = False
        for i in range(9):
            act[i] = on[i] and (t - last[i] < days[i])
        act[3] = lock
        act[5] = on[5] and stress[t]
        act[6] = on[6] and ab
        cnt = 0
        for i in range(max(0, t - blue_win + 1), t + 1):
            if blue[i]:
                cnt += 1
        raw[0] = 0
        raw[1] = 0
        raw[3] = 0
        raw[2] = v[2] * min(1.0, cnt / blue_steps)
        raw[4] = base * v[4]
        raw[5] = base * v[5]
        raw[6] = base * v[6]
        raw[7] = v[7]
        raw[8] = v[8]
        if act[4] and (act[5] or act[6]):
            if act[5] and act[6]:
                c = 5 if (pri[5], -tie[5]) > (pri[6], -tie[6]) else 6
            else:
                c = 5 if act[5] else 6
            raw[4] = raw[c] = base * v[4] * v[c]
        g = mult[t] if (f_gate and not rz[t]) else 1.0
        # 排序：优先级高者先，同级看 tie
        def_first = -1
        first = -1
        for i in range(9):
            if not act[i]:
                continue
            if first < 0 or pri[i] > pri[first] or (pri[i] == pri[first] and tie[i] < tie[first]):
                first = i
            if i != 2 and (
                def_first < 0 or pri[i] > pri[def_first] or (pri[i] == pri[def_first] and tie[i] < tie[def_first])
            ):
                def_first = i
        # GFSI 信号日以来是否出现过 CCC 压力
        gf_nostress = False
        if act[8] and f_gfab and ab:
            gf_nostress = True
            for k in range(last[8], t + 1):
                if stress[k]:
                    gf_nostress = False
                    break
        rel = f_rel and fall[t] and aboveMA[t]
        w = first
        if act[2] and f_cmp:
            bx = raw[2]
            r = def_first
            y = base if r < 0 else raw[r]
            if r not in (3, 2, 7, 8) and y > 0:
                y *= g
            if brake and r not in (2, 3) and y > 0:
                y = min(3.0, y) * 0.5
            if r not in (7, 8):
                y = max(-3.0, min(3.0, y))
            if f_capcmp and f_cap:
                if (stress[t] or cap_mode in (1, 2)) and bx > cap[t] and not rel:
                    bx = cap[t]
                if (
                    (
                        stress[t]
                        or cap_mode == 2
                        or (cap_mode == 1 and r in (7, 8))
                        or (cap_mode == 3 and r not in (7, 8))
                        or (r == 8 and gf_nostress)
                    )
                    and y > cap[t]
                    and not rel
                ):
                    y = cap[t]
            if not (bx + 1e-12 * max(1.0, abs(bx), abs(y)) >= y) and first == 2:
                w = def_first
        x = base if w < 0 else raw[w]
        if w not in (2, 3, 7, 8) and x > 0:
            x *= g
        if brake and w not in (2, 3) and x > 0:
            x = min(3.0, x) * 0.5
        if w not in (2, 7, 8):
            x = max(-3.0, min(3.0, x))
        L = levmax[t]
        if w in (2, 7, 8):
            x = min(x, maxw * L)
        else:
            x = min(x, L)
        if (
            f_cap
            and (
                stress[t]
                or cap_mode == 2
                or (cap_mode == 1 and w in (2, 7, 8))
                or (cap_mode == 3 and w not in (2, 7, 8))
                or (w == 8 and gf_nostress)
            )
            and x > cap[t]
            and not rel
        ):
            x = cap[t]
            capped[t] = 1
        exp[t] = x
        win[t] = w
        if w in (7, 8) and x > 0:
            src[t] = last[w] + (0 if w == 7 else 10**6)
    return exp, win, src, capped


@nb.njit(cache=True)
def _nav(ret, cost, days, tool, lev, bil, sel, exp, src, start, end, sig_end, band, cmult, rate, delay, skip):
    m = ret.shape[1]
    nav = np.empty(end - start + 1)
    turn = np.zeros(end - start + 1)
    hold = np.empty((end - start + 1, 2))
    gross = np.empty(end - start + 1)
    w = np.zeros(m)
    w2 = np.zeros(m)
    def_i = min(start - 1 - delay, sig_end)
    j = tool[def_i, sel[def_i]]
    h = np.zeros(m)
    if j >= 0:
        h[j] = exp[def_i] / lev[j]
    h[bil] += 1 - h[j] if j >= 0 else 1.0
    nreb = 0
    costs = 0.0
    intr = 0.0
    prev_i = def_i
    for t in range(start, end + 1):
        i = min(t - 1 - delay, sig_end)
        if t > start:
            for k in range(m):
                if k == bil and h[k] < 0:
                    c = -h[k] * rate[t] * days[t] / 365
                    h[k] -= c
                    intr += c
                elif h[k] != 0:
                    h[k] *= 1 + ret[t, k]
        N = h.sum()
        if not N > 0:
            N = 1e-300
            nav[t - start :] = 1e-300
            return nav, turn, hold, nreb, costs, intr
        if t > start:
            jt = tool[i, sel[i]]
            w[:] = 0
            wt = 0.0
            if jt >= 0:
                wt = exp[i] / lev[jt]
                w[jt] = wt
            w[bil] += 1 - wt
            mx = 0.0
            diff = False
            tot = 0.0
            for k in range(m):
                b = h[k] / N
                d = abs(w[k] - b)
                if d > mx:
                    mx = d
                if (w[k] > 1e-9) != (b > 1e-9):
                    diff = True
                tot += d
            p = min(max(0, t - 2 - delay), sig_end)
            enter = src[i] >= 0 and src[i] != src[p] and mx > 1e-9
            if (enter or mx > band + 1e-12 or diff) and not skip[t]:
                c = 0.0
                bb = h[bil] / N
                for k in range(m):
                    d = abs(w[k] - h[k] / N)
                    if d > 0 and not (k == bil and (bb < 0 or w[bil] < 0)):
                        c += d * cost[t, k]
                c *= cmult
                costs += N * c
                N *= 1 - c
                for k in range(m):
                    h[k] = w[k] * N
                nreb += 1
                turn[t - start] = tot / 2
        nav[t - start] = N
        g = 0.0
        for k in range(m):
            g += h[k] / N * lev[k]
        hold[t - start, 0] = g
        hold[t - start, 1] = h[bil] / N
    return nav, turn, hold, nreb, costs, intr


def stats(nav, dates):
    y = (dates[-1] - dates[0]).astype(int) / 365.25
    r = nav[1:] / nav[:-1] - 1
    v = r.std(ddof=1) * np.sqrt(252)
    pk = np.maximum.accumulate(nav)
    dd = nav / pk - 1
    return dict(
        cagr=(nav[-1] / nav[0]) ** (1 / y) - 1,
        g=np.log(nav[-1] / nav[0]) / y,
        mdd=dd.min(),
        sharpe=r.mean() * 252 / v if v > 0 else np.nan,
        vol=v,
    )


class Engine:
    def __init__(s, D):
        s.D = D
        s._c = {}

    def _memo(s, k, f):
        if k not in s._c:
            if len(s._c) > 4000:
                s._c.clear()
            s._c[k] = f()
        return s._c[k]

    def parts(s, p):
        D = s.D
        sc = lambda a: np.maximum(1, np.round(np.array(a) * p['gate_scale'])).astype(np.int64)
        me = np.flatnonzero(np.r_[D.mstart[1:], False])
        gate = s._memo(
            ('gate', p['gate_scale'], id(D.PQ)),
            lambda: _gate(
                D.PQ,
                D.PB,
                me,
                D.n,
                sc([150, 200, 250]),
                sc([10, 21, 42]),
                sc([150, 200, 250]),
                sc([8, 10, 12]),
                sc([9, 12, 15]),
            ),
        )
        base_lb = [105, 116, 126, 137, 147] if p['on_vote'] else [126]
        lbs = np.round(np.array(base_lb) * p['mom_scale']).astype(np.int64)
        lb0 = int(round(126 * p['mom_scale']))
        key = (
            'mom',
            p['on_vote'],
            p['mom_scale'],
            p['mom_skip'],
            p['weak_short'],
            p['weak_long'],
            p['bond_lb'],
            p['bond_lag'],
            p['bond_on'],
            p['bond_off'],
            p['on_weak'],
            p['on_bond'],
            id(D.PX),
            id(D.dgs),
        )
        if p['only_asset'] >= 0:
            sel = np.full(D.n, p['only_asset'])
        elif not p['on_mom']:
            sel = np.zeros(D.n, np.int64)
        else:
            sel = s._memo(
                key,
                lambda: _momentum(
                    D.PQ,
                    D.PX,
                    D.dgs,
                    D.mstart,
                    D.wstart,
                    D.n,
                    lbs,
                    lb0,
                    int(p['mom_skip']),
                    int(p['weak_short']),
                    int(p['weak_long']),
                    int(p['bond_lb']),
                    int(p['bond_lag']),
                    p['bond_on'],
                    p['bond_off'],
                    bool(p['on_weak']),
                    bool(p['on_bond']),
                ),
            )
        vq = s._memo(('vq', p['cap_win'], id(D.PQ)), lambda: _vol(np.nan_to_num(D.rq), D.n, int(p['cap_win'])))
        vx = s._memo(('vx', p['cap_win'], id(D.PX)), lambda: _vol(np.nan_to_num(D.rx), D.n, int(p['cap_win'])))
        vol = np.where(sel == 1, vx, vq)
        with np.errstate(divide='ignore', invalid='ignore'):
            cap = np.where(np.isnan(vol), 1e9, np.minimum(p['cap_max'], p['cap_budget'] / vol))

        def ma():
            k = int(p['rel_ma'])
            c = np.cumsum(np.r_[0, D.PQ])
            m = np.full(D.n, np.inf)
            m[k - 1 :] = (c[k:] - c[:-k]) / k
            return D.PQ > m

        return gate, sel, cap, s._memo(('ma', p['rel_ma'], id(D.PQ)), ma)

    def targets(s, p, S=None, pri=None):
        D = s.D
        S = S or D.S
        gate, sel, cap, up = s.parts(p)
        q = dict(PRI, **(pri or {}))
        pr = np.array([q[k] for k in NAMES], float)
        on = np.array(
            [
                p['on_red'],
                p['on_red_ad'],
                p['on_blue'],
                p['on_yellow'],
                p['on_top'],
                p['on_stress'],
                p['on_above'],
                p['on_tri'],
                p['on_gfsi'],
            ],
            bool,
        )
        v = np.array(
            [
                0,
                0,
                p['blue_value'],
                0,
                p['top_value'],
                p['stress_value'],
                p['above_value'],
                p['tri_value'],
                p['gfsi_value'],
            ],
            float,
        )
        dy = np.array(
            [p['red_days'], p['red_ad_days'], p['blue_window'], 1, p['top_days'], 1, 1, p['tri_days'], p['gfsi_days']],
            np.int64,
        )
        tl = D.tool[np.arange(D.n), sel]
        levmax = np.where(tl >= 0, D.lev[tl], 0.0)
        rz = S.get('rzwin', D.rzwin) if p['on_rz'] else np.zeros(D.n, bool)
        rtool = np.zeros(D.n)
        if p['dd_gate']:
            k = np.flatnonzero(tl[:-1] >= 0)
            rtool[k + 1] = np.nan_to_num(D.ret[k + 1, tl[k]])
        exp, win, src, capd = _targets(
            D.n,
            S['red'],
            S['red_ad'],
            S['blue'],
            S['yellow'],
            S['top'],
            S['stress'],
            S['above'],
            S.get('bbconf', D.bbconf),
            S.get('bbfall', D.bbfall),
            S['tri'],
            S['gfsi'],
            S.get('tdc', D.tdc),
            D.dd52,
            gate,
            rz,
            sel,
            cap,
            up,
            levmax,
            pr,
            TIE,
            on,
            v,
            dy,
            int(p['blue_window']),
            float(p['blue_steps']),
            float(p['yel_tdc']),
            float(p['yel_repair']),
            float(p['base_exp']),
            bool(p['on_bbconf']),
            bool(p['on_cap']),
            bool(p['on_release']),
            bool(p['on_gfsi_above'] and p['on_cap']),
            bool(p['on_blue_capcmp']),
            bool(p['on_blue_cmp']),
            bool(p['on_gate']),
            float(p['max_weight']),
            int(p['cap_mode']),
            bool(p['dd_gate']),
            float(p['dd_trig']),
            float(p['dd_rec']),
            rtool,
        )
        return exp, win, src, sel, capd, gate

    def run(s, p=None, S=None, pri=None, start=None, end=None, rate=None, full=False, skip=None, tg=None):
        D = s.D
        p = dict(BASE, **(p or {}))
        exp, win, src, sel, capd, gate = tg or s.targets(p, S, pri)
        a = D.start if start is None else start
        b = D.n - 1 if end is None else end
        rt = np.full(D.n, float(p['fin_rate'])) if rate is None else rate
        nav, turn, hold, nreb, cst, intr = _nav(
            np.nan_to_num(D.ret),
            np.nan_to_num(D.cost, nan=0.002),
            D.days,
            D.tool,
            D.lev,
            D.b,
            sel,
            exp,
            src,
            a,
            b,
            D.sig_end,
            p['band'],
            p['cost_mult'],
            rt,
            int(p['delay']),
            np.zeros(D.n, bool) if skip is None else skip,
        )
        m = stats(nav, D.dates[a : b + 1])
        m['turn'] = turn[1:].sum() / ((D.dates[b] - D.dates[a]).astype(int) / 365.25)
        m['nreb'] = nreb
        if full:
            m.update(nav=nav, exp=exp, win=win, src=src, sel=sel, cap=capd, gate=gate, hold=hold, turnd=turn, a=a, b=b)
        return m
