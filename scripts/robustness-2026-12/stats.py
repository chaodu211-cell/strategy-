"""PBO（CSCV）和年化夏普，d456 与 x4_final 共用。"""

from itertools import combinations

import numpy as np


def sh(x, ax=0):
    return x.mean(ax) / x.std(ax, ddof=1) * 252**0.5


def pbo(M, S=16, crit='sharpe'):
    """M: T×N。返回 PBO、样本内最优的样本外分位、样本内外夏普的斜率"""
    T = M.shape[0] // S * S
    X = M[:T].reshape(S, T // S, -1)
    s1 = X.sum(1)
    s2 = (X**2).sum(1)
    n = T // S
    C = np.array(list(combinations(range(S), S // 2)))
    A = np.zeros((len(C), S))
    A[np.arange(len(C))[:, None], C] = 1
    h = S // 2 * n

    def f(A):
        m = A @ s1 / h
        v = (A @ s2 / h - m**2) * h / (h - 1)
        return m / np.sqrt(v) * 252**0.5 if crit == 'sharpe' else A @ np.log1p(X).sum(1) / h * 252

    I, Oo = f(A), f(1 - A)
    k = I.argmax(1)
    r = np.arange(len(C))
    oo = Oo[r, k]
    w = (Oo < oo[:, None]).sum(1) / (M.shape[1] - 1)
    w = np.clip(w, 1 / (M.shape[1] + 1), 1 - 1 / (M.shape[1] + 1))
    lam = np.log(w / (1 - w))
    return dict(
        pbo=float((lam <= 0).mean()),
        rank=float(np.median(w)),
        is_=float(np.median(I[r, k])),
        oos=float(np.median(oo)),
        med=float(np.median(np.median(Oo, 1))),
        loss=float((oo < 0).mean()),
        worse=float((oo < np.median(Oo, 1)).mean()),
    )
