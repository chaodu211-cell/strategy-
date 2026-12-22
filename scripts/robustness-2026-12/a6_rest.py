"""A6：截断重放。CCC、GFSI 规则、盈利零点、Exeter 引擎只给到 T 日的数据，历史信号和目标必须不变。"""

import sys
import pandas as pd
from upstream import *
import ups_credit as C, copy

D = Data()
E = Engine(D)
U = Up(D)
full = U.signals()
base = U.run(E, full=True)
cuts = ['2009-06-30', '2012-06-29', '2015-09-30', '2018-12-31', '2020-04-30', '2022-06-30', '2024-08-30', '2026-04-30']
print('截断重放（只给到 T 的数据）：不同天数')
for T in cuts:
    t = pd.Timestamp(T)
    k = D.idx[T]
    cr = C.Credit(U.cr.ccc[:t], U.cr.nas[:t]).to_panel(D, C.U0)
    r = [int((cr[x][: k + 1] != full[x][: k + 1]).sum()) for x in ('top', 'stress', 'above')]
    g = copy.copy(U.gf)
    m = g.idx <= t
    g.idx = g.idx[m]
    g.px = g.px[m]
    g.pct = g.pct[m]
    gs = int((g.to_panel(D, C.U0)[: k + 1] != full['gfsi'][: k + 1]).sum())
    v = C.Revision()
    v.w = v.w[v.w.index <= t]
    ev = v.events(C.U0) if len(v.w) > 60 else []
    e0 = [x for x in D.raw['rzEvents'] if x <= T]
    # 引擎：把 T 之后的价格/信号全部打乱，目标 ≤T 不得变化
    D2 = Data()
    rng = np.random.default_rng(7)
    D2.ret = D.ret.copy()
    D2.ret[k + 1 :] = rng.normal(0, 0.03, D.ret[k + 1 :].shape)
    D2.set_prices(D2.ret[:, D.q], D2.ret[:, D.x], D2.ret[:, D.b])
    D2.dgs = D.dgs.copy()
    D2.dgs[k + 1 :] = rng.uniform(100, 600, D.n - k - 1)
    S2 = {a: b.copy() for a, b in full.items()}
    for a in S2:
        if S2[a].dtype == bool:
            S2[a][k + 1 :] = rng.random(D.n - k - 1) < 0.1
    x = Engine(D2).targets(dict(BASE), S2)
    print(
        T,
        'CCC 顶/压力/高于',
        r,
        'GFSI规则',
        gs,
        '盈利零点',
        (ev == e0) or ('重算', ev, '资产', e0),
        'Exeter 目标最大差 %.1e' % np.abs(x[0][: k + 1] - base['exp'][: k + 1]).max(),
        '标的不同',
        int((x[3][: k + 1] != base['sel'][: k + 1]).sum()),
    )
