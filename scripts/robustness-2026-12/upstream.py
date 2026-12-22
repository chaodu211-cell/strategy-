"""四个上游合在一起：给一组上游参数，重算全部信号 → 引擎用的 S 字典。"""

import sys
from core import *
import core, ups_bw as B, ups_credit as C

UB = dict(B.U0)
UB.update(C.U0)


class Up:
    def __init__(s, D):
        s.D = D
        s.bw = B.BW()
        s.s41 = B.s41_repo()
        s.bw.set_s41(s.s41)
        s.cr = C.Credit()
        s.gf = C.Gfsi()
        s.rv = C.Revision()
        s.c = {}

    def _m(s, k, f):
        if k not in s.c:
            if len(s.c) > 3000:
                s.c.clear()
            s.c[k] = f()
        return s.c[k]

    def signals(s, u=None, rz_days=63, only=None):
        """only: 只重算这些族，其余用面板原值"""
        u = dict(UB, **(u or {}))
        D = s.D
        S = dict(D.S)
        g = lambda ks: tuple(u[k] for k in ks)
        if only is None or 'bw' in only:
            S.update(s._m(('bw',) + g([k for k in B.U0]), lambda: s.bw.to_panel(D, u)))
        if only is None or 'ccc' in only:
            S.update(
                s._m(
                    ('ccc',) + g(['ccc_pct', 'ccc_pctwin', 'ccc_mascale', 'ccc_near', 'ccc_cool', 'ccc_lag']),
                    lambda: s.cr.to_panel(D, u),
                )
            )
        if only is None or 'bb' in only:
            S['bbconf'], S['bbfall'] = s._m(
                ('bb',) + g(['bb_ma', 'bb_rel', 'bb_slope']),
                lambda: D.bb_state(int(u['bb_ma']), int(u['bb_rel']), int(u['bb_slope'])),
            )
        if only is None or 'gfsi' in only:
            S['gfsi'] = s._m(
                ('gf',) + g(['gf_p', 'gf_r', 'gf_look', 'gf_ma', 'gf_slope', 'gf_cool', 'gf_restart', 'gf_filter']),
                lambda: s.gf.to_panel(D, u),
            )
        ev = (
            s._m(
                ('rz',) + g(['rz_n', 'rz_x', 'rz_h', 'rz_needneg', 'rz_delay']),
                lambda: s.rv.events(u, D.rz if (u['rz_n'], u['rz_x']) == (8, 13) else None),
            )
            if only is None or 'rz' in only
            else D.raw['rzEvents']
        )
        S['rzwin'] = s._m(('rzw', tuple(ev), int(rz_days)), lambda: D.rz_state(ev, int(rz_days)))
        return S

    def run(s, E, p=None, u=None, only=None, **k):
        p = p or {}
        return E.run(p, S=s.signals(u, p.get('rz_days', 63), only), **k)
