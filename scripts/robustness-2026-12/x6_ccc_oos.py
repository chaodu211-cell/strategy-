"""X6（方案外）CCC 规则的样本外检验。

ccc-spread 的规则是看 2016-10-24 以后的数据定的（signals.py 的 DESIGN_FROM），更早的部分是样本外。
但 BB 确认、BB 解除、五条均线平均、压力位封顶都是后来在全历史上加的，所以这里退回最初的规则：
单一 200 日线、没有 BB、没有封顶，再看它在 2016-10-24 以前有没有用。
策略自己的三个乘数也是全历史上挑的，因此另外随机抽乘数和见顶天数，看结论是否依赖具体取值。
"""

import pandas as pd

from core import *
import ups_credit as C

D = Data()
E = Engine(D)
CUT = D.idx['2016-10-24']
WIN = {'2016-10-24 以前': (D.start, CUT - 1), '2016-10-24 以后': (CUT - 1, D.n - 1)}
WIN['2010-01 ~ 2016-10（不含金融危机）'] = (D.idx['2010-01-04'], CUT - 1)
S0 = {k: v.copy() for k, v in D.S.items()}
KEYS = ('top', 'stress', 'above')
PLAIN = dict(on_bbconf=0, on_release=0, on_cap=0, on_gfsi_above=0)
ONLY_CCC = dict(on_red=0, on_red_ad=0, on_blue=0, on_yellow=0, on_tri=0, on_gfsi=0, on_rz=0, on_gate=0)
ONLY_CCC.update(on_mom=0, on_weak=0, on_bond=0, only_asset=0)


def original():
    """单一 200 日线的见顶 / 压力 / 高于线，搬到面板日期上"""
    c = C.Credit()
    ma = pd.Series(c.S).rolling(200).mean().values
    above = np.nan_to_num(c.S > ma, nan=0).astype(bool) & ~np.isnan(ma)
    crossed = np.r_[False, c.S[:-1] <= ma[:-1]]
    flags = dict(
        top=C.cooled(above & crossed & (c.dd >= -0.05), 63),
        stress=np.nan_to_num(C.rpct_incl(c.S, 252), nan=-1) >= 95,
        above=above,
    )
    j = c.dates.searchsorted(pd.DatetimeIndex(D.dates), side='left') - 1
    ok = (j >= 0) & (j < len(c.dates))
    out = {}
    for k, v in flags.items():
        out[k] = np.zeros(D.n, bool)
        out[k][ok] = v[j[ok]]
    return out


def run(w, p, S):
    a, z = WIN[w]
    m = E.run(p, S=S, start=a, end=z)
    return float(m['sharpe']), float(m['mdd']), float(m['cagr'])



old = original()
none = dict(S0, **{k: np.zeros(D.n, bool) for k in KEYS})
plain = dict(S0, **old)
rng = np.random.default_rng([20261222, 71])
O = {}
show = lambda m: f'{m[2]*100:5.1f}%/{m[1]*100:.0f}%/{m[0]:.2f}'
for base, extra in (('Exeter 其余模块照旧', {}), ('只做 3 倍 QQQ，其余模块全关', ONLY_CCC)):
    for w in WIN:
        x, y = WIN[w][0] - 1, min(WIN[w][1], D.sig_end + 1)
        p = dict(PLAIN, **extra)
        a, b, c = run(w, p, none), run(w, p, plain), run(w, extra, S0)
        shifts = []
        for s in rng.integers(42, y - x - 42, 1500):
            S = dict(S0)
            for k in KEYS:
                S[k] = plain[k].copy()
                S[k][x:y] = np.roll(plain[k][x:y], int(s))
            shifts.append(run(w, p, S))
        shifts = np.array(shifts)
        ps = (1 + (shifts[:, 0] >= b[0]).sum()) / (1 + len(shifts))
        pm = (1 + (shifts[:, 1] >= b[1]).sum()) / (1 + len(shifts))
        rand = []
        for _ in range(400):
            q = dict(top_value=rng.uniform(), stress_value=rng.uniform(), above_value=rng.uniform())
            rand.append(run(w, dict(p, top_days=int(rng.integers(21, 127)), **q), plain))
        d = np.array(rand) - np.array(a)
        O[f'{base}|{w}'] = dict(none=a, original=b, current=c, p_sharpe=float(ps), p_mdd=float(pm))
        O[f'{base}|{w}'].update(rand_sharpe=np.quantile(d[:, 0], [0.05, 0.5, 0.95]).tolist())
        O[f'{base}|{w}'].update(rand_better=float((d[:, 0] > 0).mean()), rand_mdd=float(np.median(d[:, 1])))
        print(f'{base}｜{w}', '（年化/回撤/夏普）')
        print(f'  没有信用规则 {show(a)}  最初的 CCC 规则 {show(b)}  现行规则 {show(c)}')
        print(f'  最初规则的平移安慰剂 p：夏普 {ps:.3f} 回撤 {pm:.3f}')
        print(
            f'  随机乘数 400 组：Δ夏普中位 {np.median(d[:,0]):+.2f}，{(d[:,0]>0).mean()*100:.0f}% 变好；Δ回撤中位 {np.median(d[:,1])*100:+.0f} 点'
        )
json.dump(O, open(W + '/x6.json', 'w'), ensure_ascii=False)
