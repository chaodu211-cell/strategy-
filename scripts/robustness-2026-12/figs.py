"""报告用图，数据全部来自 $EXETER_ROB/work/*.json，写到 docs/robustness-2026-12/figs。

字体用 WenQuanYi Zen Hei（它没有 U+2212，所以图里的负号写成 -）。
python3 figs.py 6 只画第 6 张。
"""

import datetime as dt
import json
import os
import sys

import matplotlib

matplotlib.use('Agg')
import matplotlib.dates as mdates
import matplotlib.pyplot as plt
import numpy as np

from paths import REPO, ROB

OUT = REPO + '/docs/robustness-2026-12/figs'
os.makedirs(OUT, exist_ok=True)
BLUE, ORANGE, VIOLET, GRAY, INK2, GRID = '#257de0', '#f47230', '#7a5bd0', '#a3a3a3', '#666666', '#e7e7e7'
DASH = (0, (4, 2.7))
plt.rcParams.update(
    {
        'font.family': ['WenQuanYi Zen Hei'],
        'axes.unicode_minus': False,
        'font.size': 11,
        'axes.edgecolor': '#c2c2c2',
        'axes.linewidth': 1,
        'xtick.color': '#666666',
        'ytick.color': '#191919',
        'text.color': '#191919',
        'axes.labelcolor': '#666666',
        'xtick.major.size': 0,
        'ytick.major.size': 0,
        'figure.facecolor': 'white',
        'savefig.dpi': 200,
    }
)


def load(name):
    return json.load(open(f'{ROB}/work/{name}.json'))


def axes(w, h):
    fig, ax = plt.subplots(figsize=(w, h))
    for side in ('top', 'right', 'left'):
        ax.spines[side].set_visible(False)
    ax.set_axisbelow(True)
    return fig, ax


def title(ax, text, sub, y=1.085):
    ax.text(0, y, text, transform=ax.transAxes, fontsize=14, fontweight='bold', va='bottom')
    ax.text(0, y - 0.055, sub, transform=ax.transAxes, fontsize=10.5, color=INK2, va='bottom')


def save(fig, name):
    fig.savefig(f'{OUT}/{name}.png', bbox_inches='tight', pad_inches=0.18)
    plt.close(fig)


def fig_sharpe():
    joint, placebo, mine, var = load('joint'), load('d12'), load('d3'), load('x2')
    q = lambda v: np.quantile(v, [0.05, 0.5, 0.95])
    s = lambda k: q([r[2] for r in joint[k]])
    rows = [
        ('策略参数 ±1 格', s('strategy_1'), BLUE),
        ('策略参数 ±2 格', s('strategy_2'), BLUE),
        ('上游参数 ±1 格', s('upstream_1'), BLUE),
        ('上游参数 ±2 格', s('upstream_2'), BLUE),
        ('两层一起 ±1 格', s('both_1'), BLUE),
        ('两层一起 ±2 格', s('both_2'), BLUE),
        ('两层 ±1 格 + 晚一天、成本翻倍', var['叠加|+晚一天、成本×2、融资DFF+2.5%'][:3], BLUE),
        ('…再让红点时点随机', var['叠加|+红点时点随机'][:3], BLUE),
        ('错开信号后，600 组里挑最好的', q(mine['2']['max']), GRAY),
        ('错开整条目标路径', q(placebo['path']['d']), GRAY),
    ]
    n = len(rows)
    fig, ax = axes(9, 5.2)
    for i, (_, (lo, mid, hi), color) in enumerate(rows):
        y = n - 1 - i
        ax.plot([lo, hi], [y, y], color=color, lw=2, solid_capstyle='round', alpha=0.55)
        ax.plot(mid, y, 'o', ms=9, color=color, mec='white', mew=2)
        ax.text(1.80, y, f'{mid:.2f}', va='center', ha='right', fontsize=11)
    ax.set_yticks(range(n))
    ax.set_yticklabels([r[0] for r in rows][::-1])
    ax.set_xticks([0.2, 0.4, 0.6, 0.8, 1, 1.2, 1.4, 1.6])
    ax.set_xlim(0.2, 1.82)
    ax.set_ylim(-0.7, n - 0.3)
    ax.grid(axis='x', color=GRID)
    ax.set_xlabel('夏普')
    for x, text in ((1.576, '基准 1.58'), (0.764, 'QQQ 0.76')):
        ax.axvline(x, color=INK2, lw=1.5, ls=DASH)
        ax.text(x, n - 0.25, text, ha='center', va='bottom', fontsize=10, color=INK2)
    ax.text(1.80, n - 0.25, '中位数', ha='right', va='bottom', fontsize=10, color=INK2)
    sub = '圆点 = 中位数，横线 = 5%~95%。蓝色：真实信号；灰色：把信号和行情错开后的安慰剂'
    title(ax, '参数挪一挪，夏普从 1.58 落到 1.25~1.50；再叠加摩擦和红点失灵，约 1.0', sub, 1.14)
    save(fig, '1-夏普区间')


def fig_split():
    split = load('d1b')
    names = ['红点两档', '蓝点', '黄点', 'vix反转', 'CCC三条+封顶', 'GFSI', '盈利修正零点'][::-1]
    label = {'CCC三条+封顶': 'CCC 信用规则（含封顶）', '红点两档': '红点（实心 + 空心）'}
    fig, ax = axes(9, 4.9)
    for i, k in enumerate(names):
        for off, half, color in ((0.19, '前', BLUE), (-0.19, '后', ORANGE)):
            v = split[f'{k}|{half}']['drop'][0]
            ax.barh(i + off, v, height=0.34, color=color)
            pad, ha = (0.008, 'left') if v >= 0 else (-0.008, 'right')
            ax.text(v + pad, i + off, f'{v:+.2f}', va='center', ha=ha, fontsize=10)
    ax.set_yticks(range(len(names)))
    ax.set_yticklabels([label.get(k, k) for k in names])
    ax.axvline(0, color='#c2c2c2', lw=1)
    ax.grid(axis='x', color=GRID)
    ax.set_xlim(-0.17, 0.47)
    ax.set_xlabel('去掉这一族后夏普少多少（正 = 有用）')
    handles = [plt.Rectangle((0, 0), 1, 1, color=c) for c in (BLUE, ORANGE)]
    text = ['2007-01 ~ 2017-10-17（红蓝点标定窗之前）', '2017-10-18 ~ 2026-12（标定窗及以后）']
    ax.legend(handles, text, loc='lower right', frameon=False, fontsize=10)
    sub = '每族信号对 Exeter 夏普的贡献，按 best-weights 标定窗的起点切成两段'
    title(ax, '红点只在标定窗里有用，信用规则两段都有用', sub)
    save(fig, '2-标定窗前后')


def fig_ledger():
    rows = load('e1_chain')
    days = [dt.date(2026, 10, 28)] + [dt.date.fromisoformat(r['date']) for r in rows]
    curve = lambda k: np.r_[1, np.cumprod([1 + r[k] for r in rows])] * 100
    fig, ax = axes(9, 4.6)
    ax.grid(axis='y', color=GRID)
    ends = []
    for k, text, color, z in (
        ('qqq', 'QQQ', GRAY, 2),
        ('same', '同配置回放', BLUE, 3),
        ('live', '账本（实际记录）', ORANGE, 4),
    ):
        y = curve(k)
        ax.plot(days, y, color=color, lw=2, zorder=z, solid_joinstyle='round')
        ax.plot(days[-1], y[-1], 'o', ms=8, color=color, mec='white', mew=2, zorder=z + 1)
        ends.append((y[-1], text))
    last = -1e9
    for v, text in sorted(ends):
        last = max(v, last + 1.9)
        ax.text(days[-1] + dt.timedelta(days=1), last, f'{text}  {v - 100:+.1f}%', va='center', fontsize=10.5)
    i = [r['date'] for r in rows].index('2026-12-10') + 1
    y = curve('live')[i]
    ax.annotate(
        '12-10：QQQ -3.2%，账本 -12.9%\n4 倍目标晚一天成交，正好赶上下跌',
        (days[i], y),
        (days[i] - dt.timedelta(days=27), y - 1.2),
        fontsize=10,
        color='#191919',
        arrowprops=dict(arrowstyle='-', color=INK2, lw=1),
        va='center',
    )
    ax.set_xticks([dt.date(2026, 11, 1), dt.date(2026, 11, 15), dt.date(2026, 12, 1), dt.date(2026, 12, 15)])
    ax.xaxis.set_major_formatter(mdates.DateFormatter('%m-%d'))
    ax.set_xlim(days[0], days[-1] + dt.timedelta(days=16))
    ax.set_ylabel('2026-10-28 = 100')
    sub = '各登记版本按生效期首尾相接；11-13 → 11-16 换版本那天没有记录，略去'
    title(ax, '账本比同配置回放少 9 个百分点，几乎全在 12-10 一天', sub)
    save(fig, '3-账本')


def fig_oat():
    oat = load('oat')
    base = oat['base']
    pts = []
    for row in oat['rows']:
        for k in (1, 3):
            x = row['res'][k]
            if x:
                pts.append((x['sharpe'] - base['sharpe'], (x['mdd'] - base['mdd']) * 100, row['label'], x['v']))
    bad = [p for p in pts if p[0] < -0.10 or p[1] < -5]
    ok = [p for p in pts if p not in bad]
    fig, ax = axes(9, 5)
    ax.spines['left'].set_visible(True)
    ax.grid(color=GRID)
    ax.plot([p[0] for p in ok], [p[1] for p in ok], 'o', ms=8, color=GRAY, mec='white', mew=1.2, alpha=0.75)
    ax.plot([p[0] for p in bad], [p[1] for p in bad], 'o', ms=10, color=BLUE, mec='white', mew=2)
    ax.axhline(-5, color=INK2, lw=1.5, ls=DASH)
    ax.axvline(-0.10, color=INK2, lw=1.5, ls=DASH)
    ax.set_xlabel('夏普变化')
    ax.set_ylabel('最大回撤变化（百分点）')
    ax.set_xlim(-0.125, 0.06)
    ax.set_ylim(-9.6, 3)
    place = {
        ('再平衡带', 0.35): ('再平衡带 0.25 → 0.35', -0.017, -5.75, 'left'),
        ('红点权重 VIX', 1): ('红点的 VIX 权重 2 → 1', 0.004, -7.45, 'left'),
        ('红点权重 市值加权跑赢等权', 1.5): ('红点的「市值跑赢等权」权重 1 → 1.5', -0.026, -6.38, 'left'),
        ('红点权重 杠杆温度', 1.5): ('红点的杠杆权重 3 → 1.5', -0.046, -6.55, 'right'),
        ('CCC 均线组（×180~220）', 0.8): ('CCC 均线组 ×0.8', -0.046, -7.9, 'right'),
        ('CCC 均线组（×180~220）', 1.2): ('CCC 均线组 ×1.2', -0.026, -8.2, 'left'),
    }
    for dx, dy, name, value in bad:
        text, x, y, ha = place[(name, value)]
        ax.plot([dx, x + (0.001 if ha == 'right' else -0.001)], [dy, y], color=INK2, lw=0.8, zorder=1)
        ax.text(x, y, text, fontsize=10, ha=ha, va='center')
    ax.text(0.0585, -5.15, '敏感线：回撤恶化 5 点', ha='right', va='top', fontsize=9.5, color=INK2)
    ax.text(-0.0985, 2.6, '敏感线：夏普少 0.10', ha='left', va='center', fontsize=9.5, color=INK2)
    sub = '每点 = 一个参数挪到相邻值后的全区间结果（67 个参数，上游 40 个、策略 27 个）'
    title(ax, f'单个参数挪一格：{len(pts)} 种挪法里 {len(ok)} 种稳，{len(bad)} 种只伤回撤', sub)
    save(fig, '4-单参数')


def fig_optimize():
    o = load('opt_rec')
    rows = o['rows']
    at = lambda k: (rows[k]['q'] * 100, rows[k]['g'] * 100)
    fig, ax = axes(9, 5.2)
    ax.spines['left'].set_visible(True)
    ax.grid(color=GRID)
    for n, color in (('base', BLUE), ('P', ORANGE)):
        ax.plot(*np.array(o['curve'][n]) * 100, color=color, lw=2, solid_capstyle='round', zorder=2)
        for k in (n, n + '75', n + '50'):
            ax.plot(*at(k), 'o', ms=9, color=color, mec='white', mew=2, zorder=4)
    ax.plot(*at('QQQ'), 'o', ms=9, color=GRAY, mec='white', mew=2, zorder=3)
    ax.plot(*at('P75'), 'o', ms=16, mfc='none', mec=ORANGE, mew=1.5, zorder=3)
    note = [
        ('base', '现行，满仓', 0, -2.6, 'center', 'top'),
        ('base75', '现行 ×0.75（第一步）', 0.9, -1.6, 'left', 'top'),
        ('base50', '两条都 ×0.5', 0.8, -1.2, 'left', 'top'),
        ('P', '16 套平均，满仓', 0, 2.2, 'center', 'bottom'),
        ('P75', '16 套平均 ×0.75\n（两步都做）', -4.75, 4.6, 'left', 'bottom'),
        ('QQQ', '一直拿着 QQQ', 0.8, 0, 'left', 'center'),
    ]
    for k, text, dx, dy, ha, va in note:
        x, y = at(k)
        ax.text(x + dx, y + dy, text, fontsize=10.5, ha=ha, va=va, fontweight='bold' if k == 'P75' else 'normal')
    ax.set_xlim(-0.6, 30)
    ax.set_ylim(0, 66)
    ax.set_xticks(range(0, 31, 5))
    ax.set_xticklabels([f'{x}%' for x in range(0, 31, 5)])
    ax.set_yticks(range(0, 61, 10))
    ax.set_yticklabels([f'{y}%' for y in range(0, 61, 10)])
    ax.set_xlabel('五年内回撤破 -50% 的机会')
    ax.set_ylabel('五年年化（中位）')
    sub = '曲线 = 从满仓一路缩到两成。360 组随机参数 × 五种情形，已计晚一天成交、成本翻倍和更高的融资利率'
    title(ax, '缩仓沿着曲线走，取平均才把曲线抬高', sub)
    save(fig, '5-缩仓与取平均')


def fig_improve():
    t = load('imp_judge_202')['table']
    F = (0.75, 0.8, 0.85, 0.9, 0.95, 1.0)
    at = lambda n: (t[n]['q'] * 100, t[n]['g'] * 100)
    old = np.array([at(f'P + BIL ×{f}') for f in F])
    new = np.array([at(f'P + s2（超额 50%） ×{f}') for f in F])
    ex = at('Exeter 现行')
    fig, ax = axes(9, 5.2)
    ax.spines['left'].set_visible(True)
    ax.grid(color=GRID)
    for z, color in ((old, ORANGE), (new, VIOLET)):
        ax.plot(*z.T, color=color, lw=2, solid_capstyle='round', zorder=2)
        ax.plot(*z.T, 'o', ms=8, color=color, mec='white', mew=2, zorder=3)
    ax.plot(*ex, 'o', ms=10, color=BLUE, mec='white', mew=2, zorder=3)
    ax.plot(*new[2], 'o', ms=16, mfc='none', mec=VIOLET, mew=1.5, zorder=3)
    for f, (x, y) in zip(F, new):
        ax.text(x - 0.45, y + 0.55, f'×{f:g}', fontsize=10.5, ha='right', va='bottom', fontweight='bold' if f == 0.85 else 'normal')
    ax.text(old[0][0] + 0.55, old[0][1] - 0.5, 'Exeter-River（×0.75）', fontsize=10.5, va='top')
    ax.text(old[-1][0] + 0.6, old[-1][1] - 0.2, '16 套平均，\n闲钱放 BIL', fontsize=10.5, va='top')
    ax.text(new[-1][0] + 0.6, new[-1][1] + 0.2, '16 套平均，\n闲钱放黄金和国债', fontsize=10.5, va='bottom')
    ax.text(ex[0], ex[1] - 1.0, 'Exeter', fontsize=10.5, ha='center', va='top')
    ax.set_xlim(0, 30)
    ax.set_ylim(40, 64)
    ax.set_xticks(range(0, 31, 5))
    ax.set_xticklabels([f'{x}%' for x in range(0, 31, 5)])
    ax.set_yticks(range(40, 65, 5))
    ax.set_yticklabels([f'{y}%' for y in range(40, 65, 5)])
    ax.set_xlabel('五年内回撤破 -50% 的机会')
    ax.set_ylabel('五年年化（中位）')
    sub = '六个点是系数 0.75 到 1。黄金和国债的历史超额只按一半算。360 组随机参数 × 五种情形，已计执行摩擦'
    title(ax, '换闲钱把线抬高 2 个百分点，剩下的要靠提高系数', sub)
    save(fig, '6-闲钱与系数')


DRAW = (fig_sharpe, fig_split, fig_ledger, fig_oat, fig_optimize, fig_improve)
for k, draw in enumerate(DRAW, 1):
    if not sys.argv[1:] or str(k) in sys.argv[1:]:
        draw()
print('写好', sorted(os.listdir(OUT)))
