"""模块逐个去掉 / 从空策略逐个加入。"""

import sys
from core import *

D = Data()
E = Engine(D)
b = E.run(full=True)
s = lambda m: '年化%5.1f%% 回撤%5.1f%% 夏普%.3f' % (m['cagr'] * 100, m['mdd'] * 100, m['sharpe'])
M = [
    ('红点（实心+空心）', dict(on_red=0, on_red_ad=0)),
    ('实心红点', dict(on_red=0)),
    ('空心红点', dict(on_red_ad=0)),
    ('蓝点', dict(on_blue=0)),
    ('黄点', dict(on_yellow=0)),
    ('CCC 见顶', dict(on_top=0)),
    ('CCC 压力（减仓）', dict(on_stress=0)),
    ('CCC 高于200日线', dict(on_above=0)),
    ('CCC 三条全去', dict(on_top=0, on_stress=0, on_above=0)),
    ('vix反转', dict(on_tri=0)),
    ('GFSI', dict(on_gfsi=0)),
    ('蓝点+vix反转+GFSI（全部抄底）', dict(on_blue=0, on_tri=0, on_gfsi=0)),
    ('全部减仓信号（红黄CCC）', dict(on_red=0, on_red_ad=0, on_yellow=0, on_top=0, on_stress=0, on_above=0)),
    ('熊市闸门', dict(on_gate=0)),
    ('盈利零点释放', dict(on_rz=0)),
    ('压力位封顶（含GFSI限高）', dict(on_cap=0, on_gfsi_above=0)),
    ('GFSI 限高', dict(on_gfsi_above=0)),
    ('封顶后比较', dict(on_blue_capcmp=0)),
    ('蓝点不低于才接手', dict(on_blue_cmp=0)),
    ('BB 回落解除封顶', dict(on_release=0)),
    ('BB 确认', dict(on_bbconf=0)),
    ('动量轮动（只做 QQQ）', dict(on_mom=0)),
    ('动量轮动（只做 SOXX）', dict(only_asset=1)),
    ('五回看投票（只用126）', dict(on_vote=0)),
    ('半导体走弱确认', dict(on_weak=0)),
    ('长债过滤', dict(on_bond=0)),
    ('走弱确认+长债过滤', dict(on_weak=0, on_bond=0)),
]
print('基准', s(b))
R = {}
for n, p in M:
    m = E.run(p)
    ds = b['sharpe'] - m['sharpe']
    dm = (b['mdd'] - m['mdd']) * 100
    f = '★依赖' if ds > 0.25 or dm > 10 else ''
    R[n] = [float(m[k]) for k in ('cagr', 'mdd', 'sharpe', 'g')]
    print(f'去掉 {n:22s}', s(m), 'Δ夏普%+.3f Δ回撤%+.1f' % (-ds, -dm), f)
# 逐个加入
off = dict(
    on_red=0,
    on_red_ad=0,
    on_blue=0,
    on_yellow=0,
    on_top=0,
    on_stress=0,
    on_above=0,
    on_tri=0,
    on_gfsi=0,
    on_gate=0,
    on_rz=0,
    on_cap=0,
    on_gfsi_above=0,
    on_mom=0,
    on_weak=0,
    on_bond=0,
)
A = [
    ('空：恒定 3 倍 QQQ', {}),
    ('+动量轮动 SOXX', dict(on_mom=1)),
    ('+走弱确认+长债', dict(on_weak=1, on_bond=1)),
    ('+熊市闸门', dict(on_gate=1)),
    ('+红点', dict(on_red=1, on_red_ad=1)),
    ('+黄点', dict(on_yellow=1)),
    ('+CCC 三条(含BB确认)', dict(on_top=1, on_stress=1, on_above=1)),
    ('+蓝点', dict(on_blue=1)),
    ('+压力位封顶', dict(on_cap=1)),
    ('+vix反转', dict(on_tri=1)),
    ('+GFSI(含限高)', dict(on_gfsi=1, on_gfsi_above=1)),
    ('+盈利零点释放', dict(on_rz=1)),
]
q = dict(off)
print('--- 从空策略逐个加入')
for n, p in A:
    q.update(p)
    print(f'{n:22s}', s(E.run(q)))
print('--- 单独一个模块加在「恒定3倍QQQ」上')
for n, p in A[1:]:
    q = dict(off)
    q.update(p)
    if 'CCC' in n or '封顶' in n:
        pass
    print(f'{n:22s}', s(E.run(q)))
json.dump(R, open(W + '/ablate.json', 'w'), ensure_ascii=False)
