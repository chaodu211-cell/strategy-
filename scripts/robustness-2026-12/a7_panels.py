"""A7：仓库历史里每一版冻结面板 + 现行配置各跑一次。需要完整的 git 历史（浅克隆先 git fetch --unshallow）。"""

import gzip, subprocess
from core import *
from paths import REPO


def old_panel(commit):
    path = f'{W}/panels/{commit}.json.gz'
    if not os.path.exists(path):
        cmd = ['git', '-C', REPO, 'show', f'{commit}:seed-assets/public__custom-inputs.json.gz']
        blob = subprocess.run(cmd, capture_output=True, check=True).stdout
        os.makedirs(os.path.dirname(path), exist_ok=True)
        open(path, 'wb').write(blob)
    return json.loads(gzip.open(path).read())


D = Data()
E = Engine(D)
b = E.run(full=True)
s = D.start - 1
N = dict(red=0, red_ad=1, blue=2, blue_soft=3, yellow=4, top=5, bot=6, stress=7, above=8)
end = D.idx['2026-10-22']
print('现行面板 至 10-22', {k: round(float(E.run(end=end)[k]), 4) for k in ('cagr', 'mdd', 'sharpe')})
for c in ['0361201', 'ac1b054', 'b553ef6', 'd780484', '7ce9d1e', '79f4bbd', '47ca722']:
    try:
        d = old_panel(c)
    except Exception as e:
        print(c, '读不了', str(e)[:60])
        continue
    dt = d.get('dates') or d.get('rows')
    sig = np.array([x or 0 for x in d['signals']], int)
    ix = [D.idx.get(x, -1) for x in d['dates']]
    S = {k: v.copy() for k, v in D.S.items()}
    out = {}
    for k, bit in N.items():
        v = ((sig >> bit) & 1).astype(bool)
        z = D.S[k].copy()
        for i, j in enumerate(ix):
            if j >= 0:
                z[j] = v[i]
        out[k] = (int(z[s : end + 1].sum()), int((z != D.S[k])[s : end + 1].sum()))
        S[k] = z
    m = E.run(S=S, end=end)
    print(
        c,
        d['dates'][-1],
        {k: v for k, v in out.items() if v[1]},
        '→ 年化%.1f%% 回撤%.1f%% 夏普%.3f' % (m['cagr'] * 100, m['mdd'] * 100, m['sharpe']),
    )
