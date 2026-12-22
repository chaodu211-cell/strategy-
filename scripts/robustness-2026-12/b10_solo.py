"""B10（方案外）每族上游信号单独看：信号后 QQQ 的远期收益 vs 平移安慰剂；标定窗内外分别去掉模块的影响；自身参数挪一格后信号日的重合度。"""

from paths import REPO
import sys
from upstream import *
import pandas as pd

D = Data()
E = Engine(D)
U = Up(D)
S0 = U.signals()
b = E.run(full=True)
cut = D.idx['2017-10-17']
O = {}
F = [
    ('red', '实心红点', -1, 'on_red'),
    ('red_ad', '空心红点', -1, 'on_red_ad'),
    ('yellow', '黄点', -1, 'on_yellow'),
    ('top', 'CCC见顶', -1, 'on_top'),
    ('stress', 'CCC压力', -1, 'on_stress'),
    ('above', 'CCC高于线', -1, 'on_above'),
    ('blue', '蓝点', 1, 'on_blue'),
    ('tri', 'vix反转', 1, 'on_tri'),
    ('gfsi', 'GFSI', 1, 'on_gfsi'),
    ('rz', '盈利修正零点', 1, 'on_rz'),
]
rzi = np.array([np.searchsorted(D.dates, np.datetime64(e), 'right') for e in D.raw['rzEvents']])
P = np.log(D.PQ)
A, Z = D.start, D.sig_end + 1
L = Z - A
rng = np.random.default_rng(20261222)


def fwd(h):
    r = np.full(D.n, np.nan)
    r[:-h] = P[h:] - P[:-h]
    return r


FW = {h: fwd(h) for h in (5, 20, 60)}
un = {h: np.nanmean(FW[h][A:Z]) for h in FW}


def ev(k):
    if k == 'rz':
        x = rzi
    else:
        x = np.flatnonzero(S0[k])
        x = x[(x >= A) & (x < Z)]
        x = np.array([g[0] for g in np.split(x, np.flatnonzero(np.diff(x) > 5) + 1)]) if len(x) else x
    return x[(x >= A) & (x < Z)]


print('=== 单独看：事件首日后 QQQ 的平均对数收益（减去无条件均值），p=循环平移单侧（方向与用法一致）')
print('无条件', {h: f'{v*100:.1f}%' for h, v in un.items()})
for k, n, sg, _ in F:
    x = ev(k)
    row = []
    for h in (5, 20, 60):
        q = FW[h]
        m = np.nanmean(q[x]) - un[h]
        s = rng.integers(1, L, 4000)
        pl = np.array([np.nanmean(q[(x - A + j) % L + A]) for j in s]) - un[h]
        p = (1 + (sg * pl >= sg * m).sum()) / 4001
        row.append((m, p))
    for part, z in (('前', x[x <= cut]), ('后', x[x > cut])):
        row.append(
            (
                (
                    np.nanmean(FW[20][z]) - np.nanmean(FW[20][A : cut + 1] if part == '前' else FW[20][cut + 1 : Z])
                    if len(z)
                    else np.nan
                ),
                len(z),
            )
        )
    O[n] = dict(n=len(x), fwd=[[float(a), float(c)] for a, c in row])
    print(
        f"{n:9s} {len(x):3d}次 5日{row[0][0]*100:+5.1f}% p={row[0][1]:.3f} | 20日{row[1][0]*100:+5.1f}% p={row[1][1]:.3f} | 60日{row[2][0]*100:+5.1f}% p={row[2][1]:.3f} | 20日：2017-10前{row[3][0]*100:+5.1f}%({row[3][1]}次) 后{row[4][0]*100:+5.1f}%({row[4][1]}次)"
    )
print('=== 去掉模块的代价：best-weights 标定窗（2017-10-18 起）之前 / 之后。Δ夏普、Δg = 基准 − 去掉后（正=模块有用）')


def two(p=None, S=None, g=b):
    m = E.run(p, S=S, full=True) if g is None else g
    r = np.log(m['nav'][1:] / m['nav'][:-1])
    s = np.exp(r) - 1
    k = cut - D.start
    sh = lambda x: x.mean() / x.std(ddof=1) * 252**0.5
    return sh(s[:k]), sh(s[k:]), r[:k].mean() * 252, r[k:].mean() * 252


b0 = two()
print('基准 夏普 %.2f / %.2f  g %.2f / %.2f' % b0)
Zr = lambda ks: dict(S0, **{q: np.zeros(D.n, bool) for q in ks})
M = [(n, {o: 0}, None) for k, n, _, o in F] + [
    ('best-weights 全部（红蓝黄三角）', dict(on_red=0, on_red_ad=0, on_blue=0, on_yellow=0, on_tri=0), None),
    ('CCC 全部（含封顶）', {}, Zr(['top', 'stress', 'above'])),
    ('GFSI+零点', dict(on_gfsi=0, on_rz=0), None),
    ('动量轮动', dict(on_mom=0), None),
    ('熊市闸门', dict(on_gate=0), None),
    ('走弱+长债过滤', dict(on_weak=0, on_bond=0), None),
    ('压力位封顶', dict(on_cap=0, on_gfsi_above=0), None),
]
for n, p, S in M:
    a = two(p, S, None)
    O.setdefault('split', {})[n] = [float(b0[i] - a[i]) for i in range(4)]
    print(f'{n:22s} Δ夏普 {b0[0]-a[0]:+.2f} / {b0[1]-a[1]:+.2f}   Δg {b0[2]-a[2]:+.3f} / {b0[3]-a[3]:+.3f}')
print('=== 上游自身参数挪一格：信号日与原来的重合度（Jaccard，中位/最低）')
G = json.load(open(REPO + '/docs/robustness-2026-12/grid.json'))['params']
fam = {
    'red': [g for g in G if g['name'].startswith(('red_q', 'red_win', 'red_persist', 'red_pct', 'w_', 'vix_anchor'))],
    'red_ad': [g for g in G if g['name'].startswith(('redad', 'red_persist', 'red_pct', 'w_', 'vix_anchor'))],
    'blue': [g for g in G if g['name'].startswith(('blue_th', 'blue_vix', 'blue_erp'))],
    'yellow': [g for g in G if g['name'].startswith('tdc_')],
    'tri': [g for g in G if g['name'].startswith(('vx_', 'blue_th', 'blue_vix', 'blue_erp'))],
    'top': [g for g in G if g['name'] in ('ccc_mascale', 'ccc_near', 'ccc_cool')],
    'stress': [g for g in G if g['name'] in ('ccc_pct', 'ccc_pctwin')],
    'above': [g for g in G if g['name'] == 'ccc_mascale'],
    'gfsi': [g for g in G if g['name'].startswith('gf_')],
    'rzwin': [g for g in G if g['name'] in ('rz_n', 'rz_x', 'rz_h')],
}
nm = {k: n for k, n, _, _ in F} | {'rzwin': '盈利修正零点'}
for k, gs in fam.items():
    J = []
    for g in gs:
        if g['layer'] != 'upstream':
            continue
        for j in (1, 3):
            v = g['grid'][j]
            if v is None:
                continue
            S = U.signals({g['name']: v})
            a, c = S0[k][A:Z], S[k][A:Z]
            J.append((float((a & c).sum() / max(1, (a | c).sum())), g['label'], v))
    if J:
        J.sort()
        O.setdefault('jac', {})[nm[k]] = J
        print(
            f"{nm[k]:9s} n={len(J):2d} 中位 {np.median([x[0] for x in J]):.2f} 最低 {J[0][0]:.2f}（{J[0][1]}={J[0][2]}）"
        )
json.dump(O, open(W + '/b10.json', 'w'), ensure_ascii=False)
