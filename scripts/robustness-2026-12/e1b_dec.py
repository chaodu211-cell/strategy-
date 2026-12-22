"""12-10 那天的亏损：规则（BB回落解除、当时没有10日线条件）与晚一天成交各占多少。"""

import sys
from core import *

D = Data()


class E0(Engine):  # 解除封顶不要求 QQQ>10日线（-bb 版上线时的规则）
    def parts(s, p):
        g, sel, cap, up = super().parts(p)
        return g, sel, cap, np.ones(D.n, bool)


E = Engine(D)
Eb = E0(D)
f = lambda m: '年化%5.1f%% 回撤%6.1f%% 夏普%.3f' % (m['cagr'] * 100, m['mdd'] * 100, m['sharpe'])
print('现行规则（要求站上10日线）', f(E.run()))
print('原规则（不要求）          ', f(Eb.run()))
print('没有这条解除规则          ', f(E.run(dict(on_release=0))))
e = D.idx['2026-10-22']
print(
    '只到 2026-10-22：现行', f(E.run(end=e)), '| 原规则', f(Eb.run(end=e)), '| 无', f(E.run(dict(on_release=0), end=e))
)
# -bb 版口径：GFSI 用当时的信号日 11-20、窗口40、优先级99
S = {k: v.copy() for k, v in D.S.items()}
S['gfsi'][D.idx['2026-11-02']] = False
S['gfsi'][D.idx['2026-11-20']] = True
p = dict(gfsi_days=40, on_gfsi_above=0, on_rz=0)
P = {'gfsi': 99}
a = D.idx['2026-12-04']
print('日期         QQQ     原规则·次日成交   原规则·晚一天   现行规则·次日  （敞口=前一日收盘后）')
R = [Eb.run(p, S=S, pri=P, full=True), Eb.run(dict(p, delay=1), S=S, pri=P, full=True), E.run(p, S=S, pri=P, full=True)]
for i in range(a, D.idx['2026-12-15'] + 1):
    k = i - D.start
    print(
        D.dates[i],
        '%6.2f%%' % (D.rq[i] * 100),
        '   '.join('%7.2f%% (%.2f倍)' % ((m['nav'][k] / m['nav'][k - 1] - 1) * 100, m['hold'][k - 1, 0]) for m in R),
    )
for n, m in zip(('原规则次日', '原规则晚一天', '现行次日'), R):
    print(n, '12-04→12-15 %.1f%%' % ((m['nav'][D.idx['2026-12-15'] - D.start] / m['nav'][a - D.start] - 1) * 100))
b = E.run(full=True)
r = D.S['stress'] & (b['win'] == 8) | D.S['stress'] & (b['win'] == 7) | D.S['stress'] & (b['win'] == 2)
rel = r & (b['cap'] == 0) & (np.arange(D.n) >= D.start)
print('抄底期间压力位被解除封顶的天数（现行）', int(rel.sum()), [str(D.dates[i]) for i in np.flatnonzero(rel)][:40])
bb = Eb.run(full=True)
rel2 = D.S['stress'] & np.isin(bb['win'], [2, 7, 8]) & (bb['cap'] == 0) & (np.arange(D.n) >= D.start)
print('原规则', int(rel2.sum()))
