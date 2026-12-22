"""摸底：在「16 套平均」上逐个改模块、倍数、窗口、开关，按五种情形评分，不看回测好不好看。
每条都和「16 套平均直接缩仓到同样风险」比；另分前后两段看。这里只用来挑候选，正式对照在 imp_main.py。
python3 imp_scan.py         跑（4 核约 4 分钟）并打印排名
python3 imp_scan.py show    只用已有结果打印排名"""

import sys, time
import multiprocessing as mp
from imp import *

mul = lambda p, k, f: {k: p.get(k, BASE[k]) * f}
days = lambda p, k, f: {k: max(1, int(round(p.get(k, BASE[k]) * f)))}


def changes(p):
    """名字 → 对每套参数的改动"""
    V = {
        '原样': {},
        '常态 2.5 倍': mul(p, 'base_exp', 2.5 / 3), '常态 2 倍': mul(p, 'base_exp', 2 / 3), '常态 1.5 倍': mul(p, 'base_exp', 0.5),
        '抄底都 3 倍': lim(p, 3), 'vix反转 3 倍': mul(p, 'tri_value', 0.75), 'GFSI 3 倍': mul(p, 'gfsi_value', 0.75),
        'vix反转 2 倍': mul(p, 'tri_value', 0.5), 'GFSI 2 倍': mul(p, 'gfsi_value', 0.5),
        '蓝点 2 倍': mul(p, 'blue_value', 2 / 3), '蓝点 4 倍': mul(p, 'blue_value', 4 / 3),
        'CCC 压力 0': dict(stress_value=0.0), 'CCC 压力 ×2': mul(p, 'stress_value', 2),
        '高于线 ×⅔': mul(p, 'above_value', 2 / 3), '高于线 ×4/3': mul(p, 'above_value', 4 / 3),
        '见顶 ×0.7': mul(p, 'top_value', 0.7), '红点 15 天': days(p, 'red_days', 0.5) | days(p, 'red_ad_days', 0.5),
        '红点 45 天': days(p, 'red_days', 1.5) | days(p, 'red_ad_days', 1.5), '空心红 15 天': days(p, 'red_ad_days', 0.5),
        'vix反转 23 天': days(p, 'tri_days', 2 / 3), 'vix反转 51 天': days(p, 'tri_days', 1.5),
        'GFSI 35 天': days(p, 'gfsi_days', 2 / 3), 'GFSI 80 天': days(p, 'gfsi_days', 1.5),
        '常态波动封顶': dict(cap_mode=3), '常态波动封顶 40%': dict(cap_mode=3, cap_budget=0.4), '常态波动封顶 60%': dict(cap_mode=3, cap_budget=0.6),
        '抄底波动封顶': dict(cap_mode=1), '全部波动封顶': dict(cap_mode=2),
        '动量回看 ×½': mul(p, 'mom_scale', 0.5), '动量回看 ×2': mul(p, 'mom_scale', 2), '闸门窗口 ×½': mul(p, 'gate_scale', 0.5), '闸门窗口 ×1.5': mul(p, 'gate_scale', 1.5),
        '不轮动': dict(on_mom=0),
    }  # fmt: skip
    for k, n in dict(on_red='实心红点', on_red_ad='空心红点', on_yellow='黄点', on_top='CCC 见顶', on_stress='CCC 压力', on_above='CCC 高于线', on_tri='vix反转',
                     on_gfsi='GFSI', on_blue='蓝点', on_rz='盈利零点', on_weak='走弱确认', on_bond='长债过滤', on_gate='熊市闸门', on_cap='压力位封顶',
                     on_release='封顶解除', on_bbconf='BB 确认', on_gfsi_above='GFSI 限高').items():  # fmt: skip
        V['去掉' + n] = {k: 0}
    return V


POST = ['中位数', '四分位（保守）', '超过 3 倍的部分不要', '加仓分三天、减仓立即', '轮动减半', 'SOXX 按长期波动折算', '宽 1.5 格', '宽 2 格', '34 个参数']
SLV = {
    '金½债½ 照旧': ({'GLD': 0.5, 'IEF': 0.5}, '静态', 1.0), '金½债½ 对折': ({'GLD': 0.5, 'IEF': 0.5}, '静态', 0.5), '金½债½ 零超额': ({'GLD': 0.5, 'IEF': 0.5}, '静态', 0.0),
    '金½债½ MA200 照旧': ({'GLD': 0.5, 'IEF': 0.5}, 'MA200', 1.0), '金½债½ MA200 对折': ({'GLD': 0.5, 'IEF': 0.5}, 'MA200', 0.5),
    '国债 照旧': ({'IEF': 1.0}, '静态', 1.0), '黄金 照旧': ({'GLD': 1.0}, '静态', 1.0),
}  # fmt: skip
NAMES2 = list(changes({})) + POST + list(SLV)
FF = (1.0, 0.75)


def member_targets(E, p, dp, sigs):
    """→ M[套, 天]（目标敞口）、sel、每套新进入抄底"""
    q = dict(BASE, **dict(p, **dp))
    M, en = [], []
    sel = None
    for S in sigs:
        exp, win, src, sel, _, _ = E.targets(q, S)
        M.append(exp)
        en.append((src >= 0) & (src != np.r_[-2, src[:-1]]))
    return np.array(M), sel, np.any(en, 0)


def two(avg, sel):
    X = np.zeros((len(avg), 2))
    X[:, 0], X[:, 1] = avg * (sel == 0), avg * (sel == 1)
    return X


def slow_in(X, k=3):
    """加仓分 k 天走完，减仓立即"""
    m = np.array([np.r_[np.repeat(X[:1], a, 0), X[: len(X) - a]] for a in range(k)])
    return np.minimum(X, m.mean(0))


_s = {}


def setup2():
    g = setup()
    if not _s:
        D = g['D']
        _s['sl'] = {n: sleeve(D, *a) for n, a in SLV.items()}
        v = lambda r: pd.Series(np.nan_to_num(r)).rolling(252, min_periods=60).std().values
        _s['ratio'] = np.clip(np.nan_to_num(v(D.rq) / v(D.rx), nan=1.0), 0, 1)
    return g, _s


def work(a):
    k, n = a
    g, s = setup2()
    D, U = g['D'], g['U']
    rng = np.random.default_rng([20261222, 201, k])
    out = []
    for _ in range(n):
        x = rng.uniform(-1, 1, len(GR))
        p, u0 = at(x)
        L = {'P': strata(rng, x)}
        for w, nm in ((1.5, '宽 1.5 格'), (2.0, '宽 2 格')):
            l = np.array([(rng.permutation(K) + rng.random(K)) / K * 2 - 1 for _ in GR]).T
            L[nm] = [at(np.clip(x + w * z * PUB, -2, 2))[1] for z in l]
        L['34 个参数'] = signal_sets(rng, x)
        W = World2(rng, D)
        rz = p.get('rz_days', 63)
        S = {n: [U.signals(u, rz) for u in us] for n, us in L.items()}
        V = changes(p)
        kw = dict(band=0.1 * p.get('band', 0.25) / 0.25, cost_mult=2.0, rate=g['rate'], delay=1)
        o = np.zeros((len(NAMES2) * len(FF) + len(GA), 5, 3 + 4 * RP), np.float32)
        for wi, w in enumerate(WORLDS):
            E = g['W'].get(W.asset) if w == 'F2' else g['E']
            d = E.D
            sg = {n: [W.signals(w, z) for z in v] for n, v in S.items()}

            def nav(X, ent, f):
                return nav3(np.nan_to_num(d.ret), np.nan_to_num(d.cost, nan=0.002), d.days, d.tool, d.lev, d.b, X * f, ent, d.start, d.n - 1, d.sig_end,
                             kw['band'], kw['cost_mult'], kw['rate'], kw['delay'])  # fmt: skip

            tg = {}
            for n, dp in V.items():
                M, sel, ent = member_targets(E, p, dp, sg['P'])
                tg[n] = (two(M.mean(0), sel), ent)
                if n == '原样':
                    tg['中位数'] = (two(np.median(M, 0), sel), ent)
                    tg['四分位（保守）'] = (two(np.quantile(M, 0.25, 0), sel), ent)
                    tg['超过 3 倍的部分不要'] = (two(np.minimum(M.mean(0), 3), sel), ent)
                    tg['加仓分三天、减仓立即'] = (slow_in(tg[n][0]), ent)
                    q = M.mean(0)
                    r = s['ratio'] if w != 'F2' else np.ones(d.n)
                    tg['SOXX 按长期波动折算'] = (two(np.where(sel == 1, q * r, q), sel), ent)
            tg['轮动减半'] = ((tg['原样'][0] + tg['不轮动'][0]) / 2, tg['原样'][1])
            for n in ('宽 1.5 格', '宽 2 格', '34 个参数'):
                M, sel, ent = member_targets(E, p, {}, sg[n])
                tg[n] = (two(M.mean(0), sel), ent)
            for fi, f in enumerate(FF):
                for vi, n in enumerate(NAMES2):
                    if n in SLV:
                        continue
                    v, cash, _ = nav(*tg[n], f)
                    r = v[1:] / v[:-1] - 1
                    o[vi * len(FF) + fi, wi] = outcome(r, W, g['y'])
                    if n == '原样':
                        for z, sl in s['sl'].items():
                            o[NAMES2.index(z) * len(FF) + fi, wi] = outcome(overlay(v, cash, sl, d), W, g['y'])
                        if f == 1:
                            rb = np.nan_to_num(d.rb[d.start + 1 :])
                            for gi, h in enumerate(GA):
                                o[len(NAMES2) * len(FF) + gi, wi] = outcome(h * r + (1 - h) * rb, W, g['y'])
        out.append(o)
        tidy(g)
    return np.array(out)


def show():
    X = np.load(W + '/imp_scan.npy')
    rows = [len(NAMES2) * len(FF) + i for i in range(len(GA))]

    def edge(v, line=-0.5, seg='full'):
        q, m = sc(X, v, line, seg)
        return q, m, m - same_risk(X, rows, q, line, seg)[0]

    b1, b75 = edge(0), edge(1)
    res = []
    for i, n in enumerate(NAMES2):
        a, b = edge(i * 2), edge(i * 2 + 1)
        h = [edge(i * 2 + 1, seg=s)[2] - edge(1, seg=s)[2] for s in ('one', 'two')]
        l = edge(i * 2 + 1, -0.4)[2] - edge(1, -0.4)[2]
        per = [tails(X, i * 2 + 1, w) - tails(X, 1, w) for w in range(5)]
        res.append((b[2] - b75[2], n, a[2] - b1[2], b, h, l, per))
    print(f'共 {len(NAMES2) - 1 - len(SLV)} 种改法，另有 {len(SLV)} 种闲钱放法。同样风险下，五年年化中位比「16 套平均直接缩仓」多几个百分点')
    print('改法 | ×0.75 | 满仓 | 只抽前半 只抽后半 | 按破 −40% 算 | ×0.75 时破 −50%、年化中位 | 五种情形里破 −50% 的变化')
    for e, n, a, b, h, l, per in sorted(res, reverse=True):
        print(f'{n:16s} {e*100:+5.1f} | {a*100:+5.1f} | {h[0]*100:+5.1f} {h[1]*100:+5.1f} | {l*100:+5.1f} | {b[0]:5.1%} {b[1]:.1%} | ' + ' '.join(f'{x*100:+5.1f}' for x in per))


if __name__ == '__main__':
    if sys.argv[1:] != ['show']:
        n = int(sys.argv[1]) if len(sys.argv) > 1 else 240
        t = time.time()
        with mp.Pool(4) as P:
            X = np.concatenate(P.map(work, [(k, 5) for k in range(n // 5)], chunksize=1))
        np.save(W + '/imp_scan.npy', X)
        print(X.shape, '%.0f 秒' % (time.time() - t))
    show()
