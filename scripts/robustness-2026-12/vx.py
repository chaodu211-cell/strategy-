"""从 Cboe 月度合约结算价重算期限结构：任意两腿的价差（第 a 月 − 第 b 月）。"""

from paths import ROB
import glob, os, numpy as np, pandas as pd, datetime as dt
from bisect import bisect_right

O = ROB + '/dl/vx/'


def load():
    C = {}
    for p in sorted(glob.glob(O + '20*.csv')):
        e = os.path.basename(p)[:10]
        d = {}
        for l in open(p):
            a, _, b = l.strip().partition(',')
            if a:
                v = float(b)
                d[a] = v / 10 if (a < '2007-03-26' and v > 60) else v
        C[e] = d
    return C


def curve(days, C=None, k=7):
    """→ DataFrame：当天第 1..k 个未到期月度合约的结算价（月份不连续则缺）"""
    C = C or load()
    ex = sorted(C)
    out = np.full((len(days), k), np.nan)
    mon = [int(e[:4]) * 12 + int(e[5:7]) for e in ex]
    for i, d in enumerate(days):
        j = bisect_right(ex, d)
        for q in range(k):
            if j + q < len(ex) and mon[j + q] == mon[j] + q:
                out[i, q] = C[ex[j + q]].get(d, np.nan)
    return pd.DataFrame(out, index=days, columns=range(1, k + 1))
