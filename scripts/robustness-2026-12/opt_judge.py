"""按 optimize-plan.md 的五条验收线逐条判单项候选；另报现行参数上的成绩（代价）。"""

from opt_single import *


def table(X, V, names, target, worlds=WORLDS):
    b = V.index('base')
    nV = len(V)
    out = {}
    for v, k in enumerate(V):
        tg = target.get(k.rstrip('+-'), [1, 2, 3, 4])
        cuts = [score(X, nV + f, tg) for f in range(len(FS))]
        q, g = score(X, v, tg)
        q0, g0 = score(X, b, tg)
        f, same = versus_cut(q, cuts)
        out[k] = dict(
            q=q, g=g, q0=q0, g0=g0, cut=f, same=same, edge=g - same,
            tail=[tail(X, v, w) for w in range(X.shape[2])], med=[med(X, v, w) for w in range(X.shape[2])],
            tail0=[tail(X, b, w) for w in range(X.shape[2])], med0=[med(X, b, w) for w in range(X.shape[2])],
            mdd=[float(np.median(X[:, v, w, 1])) for w in range(X.shape[2])],
            sharpe=[float(np.median(X[:, v, w, 2])) for w in range(X.shape[2])],
        )  # fmt: skip
        o = out[k]
        o['c1'] = q <= 0.8 * q0
        o['c2'] = o['edge'] >= 0
        o['c3'] = max(a - c for a, c in zip(o['tail'], o['tail0'])) <= 0.03
    return out


if __name__ == '__main__':
    X = np.load(W + '/opt_single.npy')
    R = table(X, KEYS, NAMES, TARGET)
    old = json.load(open(W + '/opt_old.json'))
    H5 = dict(a3='a3 全部多头随时封顶|1996', a4='a4 回撤闸|1996', b3='b3 轮动减半|1996')
    b = R['base']
    print(f'{len(X)} 组参数 × {REP} 条五年路径')
    print('现行：破 −50% 概率', dict(zip(WORLDS, (f'{x:.1%}' for x in b['tail']))), '五年年化中位', dict(zip(WORLDS, (f'{x:.0%}' for x in b['med']))))
    print('编号  改法              | 破−50% 现行→改后（减仓到几成才一样） | 年化 改后 / 同样风险的减仓 / 差 | 各情形破−50%变化 N F1 F2 F3 F4（百分点） | 1 2 3 4 5')
    for k in KEYS:
        if k == 'base':
            continue
        o = R[k]
        a = k.rstrip('+-')
        nb_ = [R[z] for z in (a + '-', a + '+') if z in R]
        good = [n['c1'] and n['c2'] for n in nb_]
        o['c4'] = True if not nb_ else good[0] if len(nb_) == 1 else any(good) and min(n['edge'] for n in nb_) >= -0.02
        o['c5'] = (old[H5[a]][0] - old[H5[a]][3] >= -0.01) if a in H5 else None
        t = '✓✗'
        m = lambda z: '—' if z is None else t[0] if z else t[1]
        dt = ' '.join(f'{(x-y)*100:+5.1f}' for x, y in zip(o['tail'], o['tail0']))
        line = f"{k:4s} {NAMES[a] if k == a else '':10s} | {o['q0']:.1%} → {o['q']:.1%}（{o['cut']:.2f}） | {o['g']:.1%} / {o['same']:.1%} / {o['edge']*100:+.1f} | {dt} | {m(o['c1'])} {m(o['c2'])} {m(o['c3'])}"
        print(line + (f" {m(o['c4'])} {m(o['c5'])}" if k == a else ''))
    json.dump(R, open(W + '/opt_single.json', 'w'))
    g = setup()
    S = {}
    print('=== 现行参数、历史原样（不加摩擦）：年化 / 回撤 / 夏普 | 最高敞口')
    for k, (sl, sm) in variants({}, {}).items():
        for _, du, _ in sl:
            S.setdefault(str(du), g['U'].signals(du))
        nav, hold, turn, _ = Mix(g['E']).run([(dp, S[str(du)], x) for dp, du, x in sl], sm)
        m = stats(nav, g['D'].dates[g['D'].start :])
        R[k]['now'] = [float(m['cagr']), float(m['mdd']), float(m['sharpe']), float(hold.max()), float(turn / g['y'])]
        print(f"{k:5s} {m['cagr']*100:5.1f}% / {m['mdd']*100:5.1f}% / {m['sharpe']:.3f} | {hold.max():.2f}")
    json.dump(R, open(W + '/opt_single.json', 'w'))
