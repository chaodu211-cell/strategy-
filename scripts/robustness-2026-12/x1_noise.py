"""方案外：输入小噪声（量级=实际见过的修订）与压力阈值的悬崖。"""

import sys
from upstream import *
import ups_bw as B, multiprocessing as mp, pandas as pd


def work(a):
    kind, seed, n = a
    D = Data()
    E = Engine(D)
    U = Up(D)
    rng = np.random.default_rng([20261222, 51, sum(map(ord, kind)), seed])
    out = []
    S0 = U.signals()
    bw = U.bw
    c0 = U.cr.S.copy()
    g0 = U.gf.pct.copy()
    rt, bt = bw.red_temp, bw.blue_temp
    for _ in range(n):
        S = dict(S0)
        if 'ccc' in kind or kind == 'all':
            U.cr.S = np.round(c0 + rng.normal(0, 0.03, len(c0)), 2)
            U.cr.pc = {}
            S.update(U.cr.to_panel(D, UB))
            U.cr.S = c0
        if 'temp' in kind or kind == 'all':
            e1, e2 = rng.normal(0, 1.0, bw.n), rng.normal(0, 1.0, bw.n)
            bw.red_temp = lambda u: rt(u) + e1
            bw.blue_temp = lambda u: bt(u) + e2
            S.update(bw.to_panel(D, UB))
            bw.red_temp, bw.blue_temp = rt, bt
        if 'gfsi' in kind or kind == 'all':
            S['gfsi'] = U.gf.to_panel(D, UB, pct=(g0 + rng.normal(0, 3, len(g0))).clip(0, 100))
        m = E.run(S=S)
        out.append((float(m['sharpe']), float(m['mdd']), float(m['cagr'])))
    return kind, out


if __name__ == '__main__':
    R = {}
    J = [(k, s, 60) for k in ('ccc', 'temp', 'gfsi', 'all') for s in range(4)]
    with mp.Pool(3) as p:
        for k, o in p.imap(work, J):
            R.setdefault(k, []).extend(o)
    for k, t in (
        ('ccc', 'CCC 每日 ±3bp'),
        ('temp', '红/蓝温度每日 ±1.0 分'),
        ('gfsi', 'GFSI 分位每日 ±3 点'),
        ('all', '三样一起'),
    ):
        a = np.array(R[k])
        print(
            f"{t:22s} n={len(a)} 夏普 中位{np.median(a[:,0]):.3f} 5%{np.quantile(a[:,0],.05):.3f} 95%{np.quantile(a[:,0],.95):.3f} | 回撤 中位{np.median(a[:,1])*100:.0f}% 5%{np.quantile(a[:,1],.05)*100:.0f}% 最差{a[:,1].min()*100:.0f}%"
        )
    json.dump(R, open(W + '/noise.json', 'w'))
    # 悬崖：抄底期间 CCC 分位在 95 附近时，目标敞口跳多少
    D = Data()
    E = Engine(D)
    U = Up(D)
    b = E.run(full=True)
    f = U.cr
    f.pc = {}
    f.flags(UB)
    pc = f.pc[252]
    j = f.dates.searchsorted(pd.DatetimeIndex(D.dates), side='left') - 1
    q = np.where((j >= 0), pc[np.clip(j, 0, None)], np.nan)
    r = np.arange(D.n)
    r = (r >= D.start) & (r <= D.sig_end)
    buy = np.isin(b['win'], [2, 7, 8]) & r
    s = D.S['stress']
    fl = np.flatnonzero((s[1:] != s[:-1]) & r[1:]) + 1
    print('压力状态切换次数', len(fl), '（每年 %.1f 次）' % (len(fl) / 20), '；其中抄底窗口内', int(buy[fl].sum()))
    d = np.abs(np.diff(b['exp']))
    k = [i for i in fl if buy[i] and buy[i - 1]]
    print(
        '抄底窗口内每次切换目标敞口平均跳 %.2f 倍，最大 %.2f 倍'
        % (np.mean([d[i - 1] for i in k]), max(d[i - 1] for i in k))
    )
    print(
        'CCC 分位在 93~97 之间的天数',
        int((r & (q >= 93) & (q < 97)).sum()),
        '其中抄底窗口内',
        int((buy & (q >= 93) & (q < 97)).sum()),
        '抄底总天数',
        int(buy.sum()),
    )
    i = D.sig_end
    print(
        '最近 8 天分位',
        [
            (str(D.dates[k]), round(float(q[k]), 1), bool(s[k]), round(float(b['exp'][k]), 2))
            for k in range(i - 7, i + 1)
        ],
    )
