"""C7 补充：选中 SOXX 却没有可用工具的日子，以及它对 −37.4% 回撤的影响。"""

import sys
from core import *

D = Data()
E = Engine(D)
b = E.run(full=True)
J = D.sym.index
f = lambda m: '年化%5.1f%% 回撤%5.1f%%（%s→%s） 夏普%.3f' % (
    (m['cagr'] * 100, m['mdd'] * 100) + ddw(m) + (m['sharpe'],)
)


def ddw(m):
    n = m['nav']
    pk = np.maximum.accumulate(n)
    j = int(np.argmin(n / pk))
    i = int(np.argmax(n[: j + 1]))
    d = D.dates[D.start :]
    return str(d[i]), str(d[j])


s = b['sel'] == 1
r = np.arange(D.n) >= D.start - 1
t = D.tool[:, 1]
print(
    '选中 SOXX 的天数',
    int((s & r).sum()),
    '其中没有可用工具（空仓）',
    int((s & r & (t < 0)).sum()),
    '只有1倍',
    int((s & r & (t == J('SOXX'))).sum()),
    '2倍USD',
    int((s & r & (t == J('USD'))).sum()),
)
ix = np.flatnonzero(s & r & ((t < 0) | (t == J('SOXX'))))
g = np.split(ix, np.flatnonzero(np.diff(ix) > 1) + 1)
print(
    '空档段：',
    [
        (
            str(D.dates[x[0]]),
            str(D.dates[x[-1]]),
            len(x),
            '无工具' if t[x[0]] < 0 else '1倍',
            'SOXX %+.0f%%' % ((np.prod(1 + D.rx[x[0] + 1 : x[-1] + 2]) - 1) * 100),
        )
        for x in g
        if len(x) > 3
    ],
)
print('基准', f(b))


def var(tq=None, tx=None, p=None):
    D2 = Data()
    D2.tool = D.tool.copy()
    if tx is not None:
        D2.tool[:, 1] = tx
    if tq is not None:
        D2.tool[:, 0] = tq
    return Engine(D2).run(p, full=True)


real = int(D.idx['2010-03-23'])
full = np.where(np.arange(D.n) < D.idx['2010-04-20'], J('SYN_SOXL'), J('SOXL'))
print('SOXX 三倍工具全程可用', f(var(tx=full)))
D3 = Data()
D3.tool = D.tool.copy()
m = t < 0
# 无工具时改持 QQQ 三倍，而不是空仓
E3 = Engine(D)
p = dict(BASE)
x = list(E3.targets(p))
sel = x[3].copy()
sel[(sel == 1) & (t < 0)] = 0
old = x[3]


class E4(Engine):
    def parts(s, p):
        a = list(super().parts(p))
        q = a[1].copy()
        q[(q == 1) & (t < 0)] = 0
        with np.errstate(divide='ignore', invalid='ignore'):
            v = np.where(
                q == 1,
                s._memo(('vx', p['cap_win'], id(s.D.PX)), lambda: 0),
                s._memo(('vq', p['cap_win'], id(s.D.PQ)), lambda: 0),
            )
            a[2] = np.where(np.isnan(v), 1e9, np.minimum(p['cap_max'], p['cap_budget'] / v))
        a[1] = q
        return a


print('无工具的日子改持 QQQ', f(E4(D).run(full=True)))
print('SOXX 只用 1 倍以上真实工具（不用合成）', end=' ')
D5 = Data()
D5.set_tools(synthetic=False)
D5.tool[:, 0] = D.tool[:, 0]
print(f(Engine(D5).run(full=True)))
print('从 2014-07-24（SOXL 连续可用）起：基准', end=' ')
print(
    '%.3f' % E.run(start=D.idx['2014-07-24'])['sharpe'],
    '只做QQQ %.3f' % E.run(dict(on_mom=0), start=D.idx['2014-07-24'])['sharpe'],
)
