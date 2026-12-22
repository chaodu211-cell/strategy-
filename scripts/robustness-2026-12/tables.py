"""把 $EXETER_ROB/work 里的结果排成附表 tables.md，再把各脚本的原始输出合成 raw.txt，都写到 docs/robustness-2026-12/。"""

import json
import re

import numpy as np

from paths import REPO, ROB
from run_all import JOBS, LOGS

W = ROB + '/work/'
OUT = []


def load(name):
    return json.load(open(f'{W}{name}.json'))


def pct(x, d=1):
    return f'{x * 100:.{d}f}%'.replace('-', '−')


def num(x, d=3, sign=False):
    return (f'{x:+.{d}f}' if sign else f'{x:.{d}f}').replace('-', '−')


def section(title, note=''):
    OUT.append(f'\n## {title}\n')
    if note:
        OUT.append(note + '\n')


def table(head, rows):
    OUT.append('| ' + ' | '.join(head) + ' |')
    OUT.append('|' + '|'.join(['---'] + ['---:'] * (len(head) - 1)) + '|')
    OUT.extend('| ' + ' | '.join(str(c) for c in r) + ' |' for r in rows)
    OUT.append('')


def perf(v):
    """[年化, 回撤, 夏普] → 三格"""
    return [pct(v[0]), pct(v[1]), num(v[2])]


def grade(base, sharpe, mdd):
    drop, worse = base[2] - sharpe, (base[1] - mdd) * 100
    return '脆弱' if drop > 0.25 or worse > 10 else '敏感' if drop > 0.10 or worse > 5 else '稳'


def q(a, p):
    return float(np.quantile(a, p))


oat = load('oat')
BASE = [oat['base'][k] for k in ('cagr', 'mdd', 'sharpe')]

OUT.append('# Exeter 鲁棒性分析：附表\n')
OUT.append('由 `scripts/robustness-2026-12/tables.py` 从结果文件生成，不手改。口径见 [plan.md](plan.md)，结论见 [report.md](report.md)。')
OUT.append(f'\n基准：年化 {pct(BASE[0])}，最大回撤 {pct(BASE[1])}，夏普 {num(BASE[2])}（2007-01-03 ~ 2026-12-21）。')

section('B1 / C1 单个参数逐格扰动', '每格写「夏普 / 最大回撤」，加粗的是基准值所在的格。评级只看紧挨着基准的两格。')
for layer, name in (('upstream', '上游'), ('strategy', '策略')):
    OUT.append(f'### {name}参数\n')
    rows = []
    for r in oat['rows']:
        if r['layer'] != layer:
            continue
        cells = []
        for k, x in enumerate(r['res']):
            if not x:
                cells.append('—')
                continue
            t = f"{x['v']:g}：{num(x['sharpe'], 2)} / {pct(x['mdd'], 0)}"
            cells.append(f'**{t}**' if k == 2 else t)
        g = [grade(BASE, r['res'][k]['sharpe'], r['res'][k]['mdd']) for k in (1, 3) if r['res'][k]]
        worst = '脆弱' if '脆弱' in g else '敏感' if '敏感' in g else '稳'
        rows.append([r['label'], *cells, worst])
    table(['参数', '外侧', '相邻', '基准', '相邻', '外侧', '评级'], rows)

section('B1 去掉单个分项（方案内）')
b1 = load('b1c')
table(['改动', '年化', '最大回撤', '夏普', '评级'], [[k, *perf(v), grade(BASE, v[2], v[1])] for k, v in b1.items()])

section('B2 随机抽掉标普成分股', '每档 51 次。')
rows = []
for k, v in load('members_drop').items():
    a = np.array([x[:3] for x in v])
    rows.append([f'抽掉 {float(k):.0%}', num(np.median(a[:, 2])), num(q(a[:, 2], 0.05)), pct(np.median(a[:, 1])), pct(a[:, 1].min())])
table(['', '夏普中位', '夏普 5%', '回撤中位', '回撤最差'], rows)

names = {
    'B3': 'B3 vix反转：全部事件一起挪日',
    'B3legs': 'B3 vix反转：换期限腿',
    'B6': 'B6 盈利修正零点',
    'B7': 'B7 长债过滤',
    'B8': 'B8 信用输入换成别的序列',
}
b3 = load('b3678')
for key, title in names.items():
    section(title)
    table(['改动', '年化', '最大回撤', '夏普', '评级'], [[x[0], *perf(x[1:4]), grade(BASE, x[3], x[2])] for x in b3[key]])

section('B9 信号质量', '「漏掉」= 按概率随机删掉事件；「误报」= 按同样比例随机插入假事件。每格 300 次，「全部一起」500 次。')
b9 = load('b9')
label = dict(red='实心红点', red_ad='空心红点', blue='蓝点', yellow='黄点', top='CCC 见顶', stress='CCC 压力', above='CCC 高于200日线',
             tri='vix反转', gfsi='GFSI', rz='盈利修正零点', rzwin='盈利修正零点', all='全部一起')
rows = [[label.get(k, k), *[f'{num(x[0], 2)} / {pct(x[1], 0)}' for x in v]] for k, v in b9['delay'].items()]
table(['整体晚到（夏普 / 回撤）', '1 天', '2 天', '3 天', '5 天', '10 天'], rows)
rows = []
order = lambda x: (x[0].split('|')[0] != 'miss', list(label).index(x[0].split('|')[1]), x[0].split('|')[2])
for k, v in sorted(b9['rand'].items(), key=order):
    kind, fam, p = k.split('|')
    a = np.array(v)
    rows.append([f"{label.get(fam, fam)}，{'漏掉' if kind == 'miss' else '误报'} {float(p):.0%}", num(np.median(a[:, 0])),
                 num(q(a[:, 0], 0.05)), pct(np.median(a[:, 1]), 0), pct(a[:, 1].min(), 0)])
table(['随机漏报 / 误报', '夏普中位', '夏普 5%', '回撤中位', '回撤最差'], rows)

section('C2 联合扰动', '所有参数同时随机挪，每层 2,000 次。乐观幅度 = 基准夏普 − 中位数。')
rows = []
for k, n in (('strategy_1', '策略 ±1 格'), ('strategy_2', '策略 ±2 格'), ('upstream_1', '上游 ±1 格'), ('upstream_2', '上游 ±2 格'),
             ('both_1', '两层 ±1 格'), ('both_2', '两层 ±2 格')):
    a = np.array(load('joint')[k])
    s, m = a[:, 2], a[:, 1]
    rows.append([n, f'{num(q(s, .05), 2)} / {num(np.median(s), 2)} / {num(q(s, .95), 2)}', num(BASE[2] - np.median(s), 2), pct((s < BASE[2]).mean(), 0),
                 f'{pct(np.median(m), 0)} / {pct(q(m, .05), 0)} / {pct(m.min(), 0)}', pct((m < -.5).mean(), 0), pct(np.median(a[:, 0]), 0)])
table(['', '夏普 5% / 中位 / 95%', '乐观幅度', '基准的分位', '回撤中位 / 5% / 最差', '回撤破 −50%', '年化中位'], rows)

section('C3 逐个去掉模块', '依赖 = 夏普少 0.25 以上，或回撤恶化 10 个百分点以上。')
rows = []
for k, v in load('ablate').items():
    dep = BASE[2] - v[2] > 0.25 or (BASE[1] - v[1]) * 100 > 10
    rows.append([k, *perf(v), num(v[2] - BASE[2], 3, True), '依赖' if dep else ''])
table(['去掉', '年化', '最大回撤', '夏普', '夏普变化', ''], rows)

section('C7 把 SOXX 换成别的标的', '统一用合成 3 倍、8bp 成本，和主基准口径略有不同；最后一行是只做 QQQ。')
rows = sorted(load('assets').items(), key=lambda x: (x[0] == 'QQQ', -x[1][2]))
table(['轮动对象', '年化', '最大回撤', '夏普'], [[k if k != 'QQQ' else '不轮动，只做 QQQ', *perf(v)] for k, v in rows])

section('D1 / D2 安慰剂', 'p = 错开时点后仍不差于基准的比例。平移 = 整族信号循环平移；随机日期 = 同次数、同天数、日期随机。')
d12 = load('d12')
fam = [('red', '实心红点'), ('red_ad', '空心红点'), ('blue', '蓝点'), ('yellow', '黄点'), ('top', 'CCC 见顶'), ('stress', 'CCC 压力'),
       ('above', 'CCC 高于200日线'), ('tri', 'vix反转'), ('gfsi', 'GFSI'), ('rzwin', '盈利修正零点'), ('红点两档', '红点两档一起'),
       ('CCC三条', 'CCC 三条一起'), ('抄底三类', '抄底三类一起')]
rows = []
for k, n in fam:
    a = d12.get(f'shift|{k}')
    r = next((d12[x] for x in d12 if x.endswith('|' + k) and not x.startswith('shift')), None)
    rows.append([n, num(a['med']), num(a['p'][0], 4), num(a['p'][2], 4), num(r['p'][0], 4) if r else '—', '通过' if a['p'][0] < .05 else '不通过'])
table(['信号族', '安慰剂夏普中位', '平移 p（夏普）', '平移 p（回撤）', '随机日期 p（夏普）', '判定'], rows)

section('D1b 按 best-weights 标定窗切两段（方案外）', '数字 = 去掉这一族后夏普少多少，正 = 有用；p = 随机时点能做到同样好的比例。前 = 2007-01 ~ 2017-10-17。')
d1b = load('d1b')
rows = []
for k in dict.fromkeys(x.split('|')[0] for x in d1b):
    a, b = d1b[k + '|前'], d1b[k + '|后']
    rows.append([k, num(a['drop'][0], 2, True), num(a['p'], 3), num(b['drop'][0], 2, True), num(b['p'], 3)])
table(['', '前：贡献', '前：p', '后：贡献', '后：p'], rows)

section('D4 / D5 过拟合')
d = load('d456')
rows = [[k.split('|')[1], '夏普' if k.endswith('sharpe') else '对数增长', num(v['pbo'], 2), num(v['is_'], 2), num(v['oos'], 2), num(v['med'], 2)]
        for k, v in d.items() if k.startswith('pbo')]
table(['配置池', '挑选标准', 'PBO', '样本内最优', '它的样本外', '样本外全体中位'], rows)
rows = []
for k, v in d.items():
    if k.startswith('wf'):
        _, pool, crit, win = k.split('|')
        rows.append([pool, '夏普' if crit == 'sharpe' else '对数增长', '全部历史' if win == 'None' else f'近 {win} 年', num(v['g'], 2), pct(v['ratio'], 0),
                     num(v['sharpe'], 2), pct(v['mdd'], 0)])
table(['每年重选一次', '标准', '用多长历史', 'g', '占基准', '夏普', '最大回撤'], rows)

section('D7 自助：未来几年的分布')
rows = []
for f in ('d7', 'd7_pool'):
    for k, v in load(f).items():
        name, block, days = eval(k)
        g = [np.expm1(x) for x in v['g']]
        rows.append([f'{name}，块 {block} 天，{days // 252 if days < 5000 else 20} 年', f'{pct(g[0], 0)} / {pct(g[2], 0)} / {pct(g[4], 0)}', pct(v['under']), pct(v['neg']),
                     pct(v['dd40'], 0), pct(v['dd50'], 0)])
table(['', '年化 5% / 中位 / 95%', '跑输 QQQ', '亏损', '回撤破 −40%', '回撤破 −50%'], rows)

section('D8 和简单策略比')
table(['策略', '年化', '最大回撤', '夏普'], [[k, *perf([v['cagr'], v['mdd'], v['sharpe']])] for k, v in load('d8').items()])

section('E1 各登记版本放到同一段历史上')
table(['版本', '年化', '最大回撤', '夏普'], [[k, *perf([v['cagr'], v['mdd'], v['sharpe']])] for k, v in load('e1_versions').items()])
section('E1 账本与同配置回放逐日对照')
table(['日期', '版本', '晚几天成交', '目标倍数', '账本', '同配置回放', '现行配置回放', 'QQQ'],
      [[x['date'], x['ver'].replace('custom-', ''), x['lag'], num(x['exp'], 2), pct(x['live'], 2), pct(x['same'], 2), pct(x['cur'], 2), pct(x['qqq'], 2)]
       for x in load('e1_chain')])

section('E2 上游断更', '断更期间目标停在断更前。')
rows = []
for k, v in load('e2').items():
    a = np.array(v)
    rows.append([k, num(np.median(a[:, 0])), num(q(a[:, 0], .05)), pct(np.median(a[:, 1]), 0), pct(a[:, 1].min(), 0)])
table(['', '夏普中位', '夏普 5%', '回撤中位', '回撤最差'], rows)

section('方案外：输入数据加小噪声', '每档 240 次。CCC ±3bp，红蓝点温度 ±1.0，GFSI 分位 ±3。')
rows = []
for k, n in (('ccc', 'CCC'), ('temp', '红蓝点温度'), ('gfsi', 'GFSI 分位'), ('all', '三样一起')):
    a = np.array(load('noise')[k])
    rows.append([n, num(np.median(a[:, 0])), num(q(a[:, 0], .05)), pct(np.median(a[:, 1]), 0), pct(a[:, 1].min(), 0)])
table(['', '夏普中位', '夏普 5%', '回撤中位', '回撤最差'], rows)

section(
    '方案外：最初的 CCC 规则在它没见过的年份',
    'ccc-spread 的规则是看 2016-10-24 以后的数据定的。这里退回最初的版本：单一 200 日线，没有 BB、没有封顶。'
    '每格写「年化 / 最大回撤 / 夏普」；p 来自把三种 CCC 信号一起平移 1,500 次。',
)
cell = lambda v: f'{pct(v[2], 0)} / {pct(v[1], 0)} / {num(v[0], 2)}'
rows = []
for k, v in load('x6').items():
    base, w = k.split('|')
    row = [base, w, cell(v['none']), cell(v['original']), cell(v['current'])]
    rows.append(row + [num(v['p_sharpe']), num(v['p_mdd']), pct(v['rand_better'], 0)])
table(['底子', '区间', '没有信用规则', '最初的规则', '现行规则', 'p（夏普）', 'p（回撤）', '随机乘数里变好'], rows)

section('方案外：CCC 断供时怎么降仓', '三种 CCC 信号和压力位封顶全部消失。每格写「年化 / 最大回撤 / 夏普」。')
cell = lambda v: f'{pct(v[0], 0)} / {pct(v[1], 0)} / {num(v[2], 2)}'
rows = [[f'{k} 倍', cell(a), cell(b)] for k, (a, b) in load('x5_lost').items()]
table(['底仓', '只降底仓', '抄底仓位同比例降'], rows)

section('方案外：候选改法', '左边是基准参数上的成绩；右边是放到 800 组随机参数（两层 ±1 格）里配对比较的中位变化和变好的比例。')
x2, x5 = load('x2'), load('x5')
table(['改法（基准参数）', '年化', '最大回撤', '夏普', '2017-10 前夏普', '之后夏普'],
      [[k, *perf([v['cagr'], v['mdd'], v['sharpe']]), num(v['before'], 2), num(v['after'], 2)] for k, v in x5.items()])
table(['改法（随机参数配对）', '夏普变化', '变好', 'g 变化', '变好', '前：夏普变化', '后：夏普变化'],
      [[k, num(v['d'][0], 3, True), pct(v['f'][0], 0), num(v['d'][2], 3, True), pct(v['f'][2], 0), num(v['d'][3], 3, True), num(v['d'][4], 3, True)]
       for k, v in x2.items() if not k.startswith('叠加')])

section('方案外：把折扣叠起来', '逐行累加。回撤是整整 20 年里的最大回撤。')
table(['', '夏普 5% / 中位 / 95%', '年化中位', '回撤中位', '回撤最差 5%'],
      [[k.split('|')[1], ' / '.join(num(x, 2) for x in v[:3]), pct(v[5], 0), pct(v[4], 0), pct(v[3], 0)] for k, v in x2.items() if k.startswith('叠加')])
rows = []
for k, v in load('future').items():
    a, h = k.split('|')
    n = {'0': '参数随机', '1': '再加执行摩擦', '3': '再加红点失灵、不融资'}[a]
    rows.append([f'{n}，{int(h) // 252} 年', ' / '.join(f'{x:.0f}%'.replace('-', '−') for x in (v['cagr'][0], v['cagr'][2], v['cagr'][4])), pct(v['under'], 0), pct(v['neg'], 0),
                 pct(v['ddmed'], 0), pct(v['dd40'], 0), pct(v['dd50'], 0)])
table(['未来几年（自助）', '年化 5% / 中位 / 95%', '跑输 QQQ', '亏损', '回撤中位', '回撤破 −40%', '回撤破 −50%'], rows)

DOCS = REPO + '/docs/robustness-2026-12/'
open(DOCS + 'tables.md', 'w').write('\n'.join(OUT).strip() + '\n')

RAW = ['Exeter 鲁棒性分析：各脚本的原始输出', '由 tables.py 从日志合成，去掉了进度行。脚本对应哪项检验见 scripts/robustness-2026-12/README.md。']
for name in JOBS:
    lines = open(f"{LOGS}/{name.replace(' ', '_')}.log").read().splitlines()
    RAW += ['', '', f'######## {name}', '', *(x.rstrip() for x in lines if not re.fullmatch(r'([a-z]+ )?\d+( \d+)?', x))]
open(DOCS + 'raw.txt', 'w').write('\n'.join(RAW) + '\n')
print(f'写好 tables.md {len(OUT)} 行，raw.txt {len(RAW)} 行')
