"""B9 信号质量：每族信号整体晚到、随机漏掉、随机加误报。事件=相邻信号日间隔≤5个交易日的一串。"""

import sys
from upstream import *
import multiprocessing as mp

D = Data()
E = Engine(D)
S0 = {k: v.copy() for k, v in D.S.items()}
S0['rzwin'] = D.rzwin.copy()
S0['tdc'] = D.tdc.copy()
r = np.arange(D.n)
rg = (D.start, D.sig_end)
F = dict(
    red='实心红点',
    red_ad='空心红点',
    blue='蓝点',
    yellow='黄点',
    top='CCC见顶',
    stress='CCC压力',
    above='CCC高于线',
    tri='vix反转',
    gfsi='GFSI',
    rz='盈利修正',
)
rzi = np.array([np.searchsorted(D.dates, np.datetime64(e), 'right') for e in D.raw['rzEvents']])
rzi = rzi[(rzi >= D.start) & (rzi <= D.sig_end)]


def eps(k):
    if k == 'rz':
        return [np.array([i]) for i in rzi]
    ix = np.flatnonzero(S0[k])
    ix = ix[(ix >= D.start - 60) & (ix <= D.sig_end)]
    return np.split(ix, np.flatnonzero(np.diff(ix) > 5) + 1) if len(ix) else []


EP = {k: eps(k) for k in F}


def build(k, ev):
    if k == 'rz':
        w = np.zeros(D.n, bool)
        for e in ev:
            w[int(e[0]) : int(e[0]) + 63] = True
        return w
    z = np.zeros(D.n, bool)
    for e in ev:
        z[e[(e >= 0) & (e < D.n)]] = True
    return z


key = lambda k: 'rzwin' if k == 'rz' else k


def delay(k, d):
    return build(k, [e + d for e in EP[k]])


def work(a):
    kind, k, q, seed, n = a
    rng = np.random.default_rng(
        [20261222, sum(map(ord, kind + k)), int(q * 100), seed]
    )
    out = []
    ks = list(F) if k == 'all' else [k]
    for _ in range(n):
        S = dict(S0)
        for kk in ks:
            ev = EP[kk]
            if kind == 'miss':
                ev = [e for e in ev if rng.random() >= q]
            else:
                m = rng.binomial(len(ev), q) if len(ev) * q < 30 else int(round(len(ev) * q))
                m = max(m, 0)
                add = []
                for _j in range(m):
                    e = ev[rng.integers(len(ev))]
                    add.append(e - e[0] + rng.integers(D.start, D.sig_end - 5))
                ev = ev + add
            S[key(kk)] = build(kk, ev)
        x = E.run(S=S)
        out.append((float(x['sharpe']), float(x['mdd']), float(x['cagr'])))
    return kind, k, q, out


if __name__ == '__main__':
    b = E.run(S=S0)
    O = dict(base=[float(b[k]) for k in ('sharpe', 'mdd', 'cagr')], n={k: len(v) for k, v in EP.items()})
    f = lambda m: f"{m['sharpe']:.3f}/{m['mdd']*100:.0f}"
    print('基准', f(b), '事件数', {F[k]: len(v) for k, v in EP.items()})
    print('=== 整体晚到（夏普/回撤）：晚 1 / 2 / 3 / 5 / 10 天')
    O['delay'] = {}
    for k in list(F) + ['all']:
        row = []
        for d in (1, 2, 3, 5, 10):
            S = dict(S0)
            for kk in (F if k == 'all' else [k]):
                S[key(kk)] = delay(kk, d)
            m = E.run(S=S)
            row.append(m)
        O['delay'][k] = [(float(m['sharpe']), float(m['mdd']), float(m['cagr'])) for m in row]
        print(f"{F.get(k,'全部上游一起'):10s}", '  '.join(f(m) for m in row))
    J = [
        (kind, k, q, s, (150 if k != 'all' else 250))
        for kind in ('miss', 'false')
        for k in list(F) + ['all']
        for q in (0.1, 0.2, 0.3)
        for s in range(2)
    ]
    R = {}
    with mp.Pool(4) as p:
        for kind, k, q, o in p.imap(work, J):
            R.setdefault((kind, k, q), []).extend(o)
    for kind, t in (('miss', '随机漏掉'), ('false', '随机多出误报（按原事件的长度）')):
        print('===', t, '10% / 20% / 30%：夏普中位（5%分位）回撤中位（最差）')
        for k in list(F) + ['all']:
            s = []
            for q in (0.1, 0.2, 0.3):
                a = np.array(R[(kind, k, q)])
                s.append(
                    f"{np.median(a[:,0]):.3f}({np.quantile(a[:,0],.05):.3f}) {np.median(a[:,1])*100:.0f}({a[:,1].min()*100:.0f})"
                )
            print(f"{F.get(k,'全部上游一起'):10s}", ' | '.join(s))
    O['rand'] = {f'{a}|{k}|{q}': np.array(v).tolist() for (a, k, q), v in R.items()}
    json.dump(O, open(W + '/b9.json', 'w'))
