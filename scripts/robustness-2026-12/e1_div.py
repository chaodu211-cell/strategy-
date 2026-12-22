"""E1 补充：证据快照里 BIL 的除息什么时候才进复权价。"""

from paths import REPO
import json, glob

for sym, a, b in (
    ('BIL', '2026-10-30', '2026-11-02'),
    ('BIL', '2026-11-30', '2026-12-01'),
    ('QQQ', '2026-12-18', '2026-12-21'),
):
    print(sym, b)
    for f in sorted(glob.glob(REPO + '/tracking/evidence/*.json')):
        d = json.load(open(f))
        m = {r['date']: r['prices'][sym] for r in d['marketRows']}
        if a in m and b in m:
            print('  抓取于', d['marketFetchedAt'][:16], '日收益 %.3f%%' % ((m[b] / m[a] - 1) * 100), a, round(m[a], 3))
