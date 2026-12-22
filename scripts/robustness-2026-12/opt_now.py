"""方案外：各版放在现行参数、历史原样上的成绩（代价）、换一批抽样差多少、今天的目标仓位、CCC 断供。
正式用的 16 套固定为 SEED 这一批，不挑；写到 docs/robustness-2026-12/optimize-sets.json。"""

from opt_rec import *
from paths import REPO
from upstream import UB

SEED = 97
g = setup()
D, U, E = g['D'], g['U'], g['E']
x0 = np.zeros(len(GR))
P0, U0 = {}, {}
cut = D.idx['2017-10-17'] - D.start
sh = lambda r: float(r.mean() / r.std(ddof=1) * 252**0.5)
SETS = strata(np.random.default_rng([20261222, SEED]), x0)
FULL = signal_sets(np.random.default_rng([20261222, SEED, 1]), x0)
NN = {
    'base': '现行', 'a1': '抄底 3 倍', 'base75': '七五折', 'base50': '五折', 'P': '16 套平均', 'P75': '16 套平均 + 七五折', 'P50': '16 套平均 + 五折',
    'S': '34 个参数都挪的 16 套', 'a1+b3+S': '三条一起（34 个参数）', 'b3+P75': '16 套平均 + 七五折 + 轮动减半',
}  # fmt: skip
how = lambda n: dict(band=0.25 * BAND.get(n, 1), scale=SCALE.get(n, 1.0))


def sleeves(name, ms=SETS, full=FULL):
    return [(p, U.signals(u, 63), w) for p, u, w in rec(name, (P0, U0), ms, full)]


def line(sl, **k):
    nav, hold, turn, X = Mix(E).run(sl, 1, **k)
    m = stats(nav, D.dates[D.start :])
    r = nav[1:] / nav[:-1] - 1
    y = D.dates[D.start + 1 :].astype('datetime64[Y]').astype(int) + 1970
    t = X[D.start - 1 : D.sig_end + 1].sum(1)
    return dict(
        cagr=float(m['cagr']), mdd=float(m['mdd']), sharpe=float(m['sharpe']), before=sh(r[:cut]), after=sh(r[cut:]),
        turn=float(turn / g['y']), top=float(t.max()), fin=float((t > 3 + 1e-9).mean()), worst=float(r.min()),
        now=[float(v) for v in X[D.sig_end]], years={int(a): float(np.prod(1 + r[y == a]) - 1) for a in (2008, 2011, 2020, 2022, 2026)},
    )  # fmt: skip


f3 = lambda m: f"{m['cagr']:.1%} / {m['mdd']:.1%} / {m['sharpe']:.3f}"

if __name__ == '__main__':
    fr = dict(delay=1, cost_mult=2.0, rate=g['rate'])
    O = {}
    print('改法 | 年化 / 回撤 / 夏普 | 2017-10 前、后夏普 | 加摩擦 | 每年换手 目标最高敞口 超过 3 倍的日子 最差一天 | 最新目标 QQQ/SOXX 倍数 | 年份')
    for n in NN:
        a, b = line(sleeves(n), **how(n)), line(sleeves(n), **how(n), **fr)
        O[n] = a | dict(friction=[b['cagr'], b['mdd'], b['sharpe']])
        print(
            f"{NN[n]:20s} | {f3(a)} | {a['before']:.2f} {a['after']:.2f} | {f3(b)} | {a['turn']:.1f} {a['top']:.2f} {a['fin']:.0%} {a['worst']:.1%}"
            f" | {a['now'][0]:.2f} / {a['now'][1]:.2f} | " + ' '.join(f'{k}:{v:+.0%}' for k, v in a['years'].items())
        )
    print('=== 换 24 批抽样：最低 ~ 中位 ~ 最高（推荐版）')
    z = [line(sleeves('P75', strata(np.random.default_rng([20261222, 98, j]), x0)), **how('P75')) for j in range(24)]
    O['seeds'] = {q: [float(v) for v in np.quantile([a[q] for a in z], [0, 0.5, 1])] for q in ('cagr', 'mdd', 'sharpe')}
    print({q: [round(v, 3) for v in o] for q, o in O['seeds'].items()}, '最新目标', sorted(round(sum(a['now']), 2) for a in z))
    print('=== 今天的 16 套各说什么（满仓口径），信号日', D.dates[D.sig_end])
    t = D.sig_end
    now = []
    for u in SETS:
        S = U.signals(u, 63)
        X = Mix(E).target([({}, S, 1.0)])[0][t]
        now.append(round(float(X.sum()), 3))
        yl = np.flatnonzero(S['yellow'][: t + 1])[-1]
        print(f'  {X.sum():.2f} 倍 | CCC 压力 {bool(S["stress"][t])} 高于 200 日线 {bool(S["above"][t])} | 最近黄点 {D.dates[yl]} GFSI {D.dates[np.flatnonzero(S["gfsi"][: t + 1])[-1]]}')
    O['now16'] = now
    print('=== CCC 断供（三种 CCC 信号全无，封顶也失效）：推荐版再乘 f')
    none = lambda S: dict(S, **{k: np.zeros(D.n, bool) for k in ('top', 'stress', 'above')})
    for n in ('base', 'P75'):
        for f in (1, 0.75, 0.67, 0.5):
            sl = [(p, none(S), w) for p, S, w in sleeves(n)]
            a = line(sl, **(how(n) | dict(scale=f * how(n)['scale'])))
            O[f'lost|{n}|{f}'] = [a['cagr'], a['mdd'], a['sharpe']]
            print(f'  {NN[n]} ×{f}: {f3(a)}')
    json.dump(O, open(W + '/opt_now.json', 'w'), ensure_ascii=False)
    keep = [q['name'] for q, s in zip(GR, PUB) if s]
    tidy_ = lambda v: int(v) if float(v).is_integer() else round(float(v), 4)
    doc = dict(note='由 opt_now.py 生成：推荐版的 16 套信号参数。只列会挪的；没列的用线上现行值。', seed=[20261222, SEED],
               current={k: tidy_(UB[k]) for k in keep}, sets=[{k: tidy_(u[k]) for k in keep} for u in SETS])  # fmt: skip
    with open(REPO + '/docs/robustness-2026-12/optimize-sets.json', 'w', encoding='utf-8') as fh:
        fh.write('{\n' + ',\n'.join(f'"{k}": ' + (('[\n  ' + ',\n  '.join(json.dumps(s) for s in v) + '\n]') if k == 'sets' else json.dumps(v, ensure_ascii=False)) for k, v in doc.items()) + '\n}\n')
