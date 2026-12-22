"""逐事件剔除：每一段独立信号去掉后重跑，看对数增长少多少。"""

import sys
from core import *

D = Data()
E = Engine(D)
b = E.run(full=True)
G = b['g'] * ((D.dates[-1] - D.dates[D.start]).astype(int) / 365.25)
s0 = D.start - 1


def runs(ix, gap):
    out = []
    for i in ix:
        if out and i - out[-1][-1] <= gap:
            out[-1].append(i)
        else:
            out.append([i])
    return out


fam = dict(
    红=(('red', 'red_ad'), 30),
    蓝=(('blue',), 40),
    黄=(('yellow',), 0),
    见顶=(('top',), 0),
    压力=(('stress',), 20),
    高于=(('above',), 20),
    三角=(('tri',), 0),
    GFSI=(('gfsi',), 0),
)
R = []
for f, (ks, gap) in fam.items():
    u = np.zeros(D.n, bool)
    for k in ks:
        u |= D.S[k]
    for ev in runs([i for i in np.flatnonzero(u) if i >= s0 - 60 and i <= D.sig_end], gap):
        S = {k: v.copy() for k, v in D.S.items()}
        for k in ks:
            S[k][ev[0] : ev[-1] + 1] = False
        m = E.run(S=S)
        R.append(
            (
                f,
                str(D.dates[ev[0]]),
                str(D.dates[ev[-1]]),
                len(ev),
                float((b['g'] - m['g']) * G / b['g']),
                float(m['sharpe']),
                float(m['mdd']),
                float(m['cagr']),
            )
        )
for e in D.raw['rzEvents']:
    D2 = D.rz_state([x for x in D.raw['rzEvents'] if x != e], 63)
    S = dict(D.S, rzwin=D2)
    m = E.run(S=S)
    R.append(
        ('零点', e, e, 1, float((b['g'] - m['g']) * G / b['g']), float(m['sharpe']), float(m['mdd']), float(m['cagr']))
    )
R.sort(key=lambda r: -r[4])
print('总对数增长 %.2f；事件数 %d' % (G, len(R)))
print('贡献最大的 15 次：')
for r in R[:15]:
    print(f'  {r[0]} {r[1]}~{r[2]} 贡献 {r[4]:.3f} ({r[4]/G:.1%})  去掉后 年化{r[7]:.1%} 回撤{r[6]:.1%} 夏普{r[5]:.3f}')
print('拖累最大的 8 次：')
for r in R[::-1][:8]:
    print(f'  {r[0]} {r[1]}~{r[2]} 贡献 {r[4]:.3f}  去掉后 夏普{r[5]:.3f} 回撤{r[6]:.1%}')
print(
    '最大1次 %.1f%%  最大5次合计 %.1f%%  最大10次 %.1f%%'
    % (R[0][4] / G * 100, sum(r[4] for r in R[:5]) / G * 100, sum(r[4] for r in R[:10]) / G * 100)
)
print('去掉后回撤最差的 6 次：', [(r[0], r[1], round(r[6] * 100, 1)) for r in sorted(R, key=lambda r: r[6])[:6]])
for f in list(fam) + ['零点']:
    x = [r[4] for r in R if r[0] == f]
    print(
        f,
        '次数',
        len(x),
        '正贡献',
        sum(v > 1e-9 for v in x),
        '零',
        sum(abs(v) <= 1e-9 for v in x),
        '合计 %.2f 中位 %.3f 最大占该族 %.0f%%'
        % (sum(x), np.median(x), 100 * max(x) / sum(v for v in x if v > 0) if any(v > 0 for v in x) else 0),
    )


# 同时去掉最大 5 次
def rm(rs):
    S = {k: v.copy() for k, v in D.S.items()}
    ev = list(D.raw['rzEvents'])
    for r in rs:
        if r[0] == '零点':
            ev = [x for x in ev if x != r[1]]
            continue
        for k in fam[r[0]][0]:
            S[k][D.idx[r[1]] : D.idx[r[2]] + 1] = False
    S['rzwin'] = D.rz_state(ev, 63)
    return E.run(S=S)


for n in (1, 3, 5, 10):
    m = rm(R[:n])
    print(
        f'同时去掉最大 {n} 次：年化{m["cagr"]:.1%} 回撤{m["mdd"]:.1%} 夏普{m["sharpe"]:.3f}  g 降 {(1-m["g"]/b["g"]):.1%}'
    )
# 逐年与最好的日子
nav = b['nav']
r = nav[1:] / nav[:-1] - 1
yr = D.dates[D.start + 1 :].astype('datetime64[Y]').astype(int) + 1970
q = D.rq[D.start + 1 :]
print('年份  Exeter   QQQ   | 去掉该年后的夏普 / g')
for y in np.unique(yr):
    k = yr != y
    x = r[k]
    print(
        y,
        '%7.1f%% %6.1f%% | %.3f %.3f'
        % (
            (np.prod(1 + r[~k]) - 1) * 100,
            (np.prod(1 + q[~k]) - 1) * 100,
            x.mean() * 252 / (x.std(ddof=1) * 252**0.5),
            np.log1p(x).sum() / (len(x) / 252),
        ),
    )
o = np.argsort(-r)
for n in (5, 10, 20, 30):
    x = np.delete(r, o[:n])
    print(
        f'去掉最好的 {n} 天：g {np.log1p(x).sum()/((D.dates[-1]-D.dates[D.start]).astype(int)/365.25):.3f}（基准 {b["g"]:.3f}），再去掉最差 {n} 天 {np.log1p(np.delete(r,np.r_[o[:n],o[-n:]])).sum()/((D.dates[-1]-D.dates[D.start]).astype(int)/365.25):.3f}'
    )
json.dump(R, open(W + '/events.json', 'w'), ensure_ascii=False)
