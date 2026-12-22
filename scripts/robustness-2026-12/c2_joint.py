"""联合扰动：全部参数同时随机挪。layer ∈ strategy/upstream/both；amp ∈ 1(±1格)/2(±2格)"""

from paths import ROB, REPO
import sys
import multiprocessing as mp, numpy as np, json

GR = json.load(open(REPO + '/docs/robustness-2026-12/grid.json'))['params']
INT = {
    'red_days',
    'red_ad_days',
    'blue_window',
    'blue_steps',
    'top_days',
    'tri_days',
    'gfsi_days',
    'cap_win',
    'rel_ma',
    'mom_skip',
    'weak_short',
    'weak_long',
    'rz_days',
    'red_win',
    'redad_win',
    'red_persist',
    'red_pctwin',
    'tdc_persist',
    'ccc_pctwin',
    'ccc_cool',
    'bb_ma',
    'bb_rel',
    'bb_slope',
    'gf_look',
    'gf_ma',
    'gf_slope',
    'gf_cool',
    'rz_n',
    'rz_x',
    'bond_lb',
}


def draw(rng, layer, amp):
    p, u = {}, {}
    from core import BASE

    for g in GR:
        x = rng.uniform(-amp, amp)
        if layer != 'both' and g['layer'] != layer:
            continue
        gr = [g['base'] if v is None else v for v in g['grid']]
        v = float(np.interp(x, [-2, -1, 0, 1, 2], gr))
        if g['name'] in INT:
            v = int(round(v))
        (p if g['name'] in BASE else u)[g['name']] = v
    if 'bond_off' in p:
        p['bond_off'] = min(p['bond_off'], p['bond_on'])
    if 'tdc_rearm' in u:
        u['tdc_rearm'] = min(u['tdc_rearm'], u['tdc_th'] - 1)
    return p, u


def work(a):
    layer, amp, k, n = a
    from upstream import Data, Engine, Up

    D = Data()
    E = Engine(D)
    U = Up(D)
    rng = np.random.default_rng([20261222, ['strategy', 'upstream', 'both'].index(layer), amp, k])
    mid = D.idx['2016-12-30'] - D.start
    out = []
    sh = lambda x: float(x.mean() * 252 / (x.std(ddof=1) * 252**0.5))
    for i in range(n):
        p, u = draw(rng, layer, amp)
        m = U.run(E, p, u, full=True)
        r = m['nav'][1:] / m['nav'][:-1] - 1
        out.append([float(m[x]) for x in ('cagr', 'mdd', 'sharpe', 'g', 'turn')] + [sh(r[:mid]), sh(r[mid:])])
        if i % 60 == 0:
            E._c.clear()
            U.c.clear()
            U.bw.c.clear()
            U.cr.pc = {k: v for k, v in U.cr.pc.items() if k == 252}
    return layer, amp, out


if __name__ == '__main__':
    N = 2000
    J = [(l, a, k, 125) for l in ('strategy', 'upstream', 'both') for a in (1, 2) for k in range(N // 125)]
    R = {}
    with mp.Pool(4) as P:
        for l, a, o in P.imap(work, J):
            R.setdefault(f'{l}_{a}', []).extend(o)
            print(l, a, len(R[f'{l}_{a}']), flush=True)
    json.dump(R, open(ROB + '/work/joint.json', 'w'))
    print('done')
