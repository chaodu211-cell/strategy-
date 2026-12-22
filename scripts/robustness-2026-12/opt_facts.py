"""方案外：方案正文要用的零碎数字。仓位刻度、停下来重查的线、调仓次数、GFSI 窗口、单日大跌。"""

from opt_now import *

X, Y = np.load(W + '/opt_rec.npy'), np.load(W + '/opt_rec1y.npy')
V, A = list(NR), [1, 2, 3, 4]
nV, nF = len(V), len(FS)
half = lambda x: 0.5 * x[0] + 0.5 * float(np.mean(x[1:]))
O = {}
print('=== 仓位刻度（取平均的版本 / 现行，缩到 f）')
for f in (1, 0.9, 0.8, 0.75, 0.6, 0.5, 0.4):
    i = int(np.argmin(abs(FS - f)))
    r = {}
    for n, j in (('P', nV + nF + i), ('base', nV + i)):
        q, m = score(X, j, A)
        r[n] = dict(q=q, g=m, dd=half([float(np.median(X[:, j, w][:, 4::2])) for w in range(5)]), lo=half([float(np.quantile(X[:, j, w][:, 3::2], 0.05)) for w in range(5)]),
                    qn=tail(X, j, 0), qf=float(np.mean([tail(X, j, w) for w in A])), gn=med(X, j, 0), gf=float(np.mean([med(X, j, w) for w in A])))  # fmt: skip
    O[f'size|{f}'] = r
    print(f"×{f:.2f} " + ' | '.join(f"{NR[n]} 破−50% {v['q']:.1%}（{v['qn']:.1%}/{v['qf']:.1%}） 年化 {v['g']:.1%}（{v['gn']:.0%}/{v['gf']:.0%}） 五年内最大回撤中位 {v['dd']:.0%} 最差5% {v['lo']:.0%}" for n, v in r.items()))
print('=== 停下来重查的线：一年内碰到的机会（信号都灵 / 四种失灵平均）')
for n in ('base', 'base75', 'P75'):
    j = V.index(n)
    p = lambda w, c, z: float((Y[:, j, w][:, c::2] < z).mean())
    for c, z in ((3, 0.0), (3, -0.05), (3, -0.06), (3, -0.08), (3, -0.1), (3, -0.12), (3, -0.15), (4, -0.35), (4, -0.4), (4, -0.45), (4, -0.5)):
        a, b = p(0, c, z), float(np.mean([p(w, c, z) for w in A]))
        O[f'line|{n}|{c}|{z}'] = [a, b]
        print(f"{NR[n]:14s} {'一年收益' if c == 3 else '年内回撤'} 低于 {z:.0%}: {a:.1%} / {b:.1%}")
print('=== 调仓')
for n in ('base', 'base75', 'P', 'P75'):
    nav, hold, turn, T = Mix(E).run(sleeves(n), 1, **how(n))
    d = np.abs(np.diff(hold))
    nz = float((np.abs(np.diff(T[D.start - 1 : D.sig_end + 1].sum(1))) > 0.05).sum() / g['y'])
    s = T[D.start - 1 : D.sig_end + 1].sum(1)
    O[f'trade|{n}'] = [float(turn / g['y']), nz, float(np.abs(np.diff(s)).max()), float(np.quantile(np.abs(np.diff(s))[np.abs(np.diff(s)) > 0.05], 0.9)), float(s.mean())]
    print(f"{NR[n]:14s} 每年换手 {turn/g['y']:.1f} 倍净资产；目标变动超过 0.05 倍的日子每年 {nz:.0f} 天，单次变动的 90% 分位 {O[f'trade|{n}'][3]:.2f} 倍、最大 {O[f'trade|{n}'][2]:.2f} 倍；平均目标敞口 {s.mean():.2f}")


def walk(sl, band, scale=1.0, days=None):
    """慢速逐日重放，记下哪些天真的下单；给了 days 就只在这些天按当天的目标下单（照着网站的调仓日手动做）"""
    X, ent = Mix(E).target(sl)
    ret, cost, b = np.nan_to_num(D.ret), np.nan_to_num(D.cost, nan=0.002), D.b

    def weights(i):
        w = np.zeros(ret.shape[1])
        for a in (0, 1):
            if D.tool[i, a] >= 0:
                w[D.tool[i, a]] += scale * X[i, a] / D.lev[D.tool[i, a]]
        w[b] += 1 - w.sum()
        return w

    h, nav, done = weights(D.start - 1), [1.0], []
    for t in range(D.start + 1, D.n):
        i, p = min(t - 1, D.sig_end), min(t - 2, D.sig_end)
        h = h * np.where((np.arange(len(h)) == b) & (h < 0), 1 + 0.05 * D.days[t] / 365, 1 + ret[t])
        N, w = h.sum(), weights(i)
        d = abs(w - h / N)
        go = (ent[i] and i != p and d.max() > 1e-9) or d.max() > band + 1e-12 or ((w > 1e-9) != (h / N > 1e-9)).any()
        if go if days is None else t in days:
            free = (np.arange(len(h)) == b) & (h[b] < 0 or w[b] < 0)
            N *= 1 - (d * cost[t])[~free].sum()
            h = w * N
            done.append((t, d.sum() / 2))
        nav.append(N)
    return np.array(nav), done


print('=== 真正下单的日子（逐日重放；与快引擎的净值最大相对差）')
keep = None
for n in ('base', 'base75', 'P75', 'P50'):
    nav, done = walk(sleeves(n), 0.25 * BAND.get(n, 1), SCALE.get(n, 1.0))
    fast = Mix(E).run(sleeves(n), 1, **how(n))[0]
    keep = keep or {t for t, _ in done}
    size = np.array([v for _, v in done])
    O[f'orders|{n}'] = [len(done) / g['y'], float(np.median(size)), float((size > 0.5).sum() / g['y'])]
    print(f"{NR[n]:14s} 每年 {len(done)/g['y']:.0f} 天，中位每次换 {np.median(size):.0%} 净资产，换手超过 50% 的每年 {(size > 0.5).sum()/g['y']:.0f} 天；差 {np.max(abs(nav/fast-1)):.0e}")
for f in (0.75, 0.5):
    nav, done = walk(sleeves('base'), 0.25, f, keep)
    size = np.array([v for _, v in done])
    m = stats(nav, D.dates[D.start :])
    O[f'follow|{f}'] = [float(m[k]) for k in ('cagr', 'mdd', 'sharpe')]
    O[f'follow|{f}'] += [len(done) / g['y'], float(np.median(size)), float(size.sum() / g['y'])]
    print(f"只在现行策略调仓的那些天，按目标 ×{f} 下单：{f3(m)}；每年 {len(done)/g['y']:.0f} 天，中位每次换 {np.median(size):.0%}，全年换手 {size.sum()/g['y']:.1f} 倍")
hol = pd.to_datetime(['2026-11-26', '2026-12-25', '2027-01-01', '2027-01-18', '2027-02-15'])
days = pd.bdate_range('2026-11-20', '2027-03-15').difference(hol)
print('GFSI 窗口最后一天（含 11-20 共 53 个交易日）', days[52].date(), '；到 12-21 已过', int((days <= '2026-12-21').sum()), '天')
json.dump(O, open(W + '/opt_facts.json', 'w'), ensure_ascii=False)
