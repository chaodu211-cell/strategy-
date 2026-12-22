"""B5：用自己下载的原始数据重建 GFSI（缺 4 个欧央行/STOXX 成分），核对发布的 3 年分位，再逐个去掉成分、随机去掉一批、换别的压力指数。"""

from paths import ROB, UP
import sys, glob

sys.path.insert(0, UP + '/GFSI/scripts')
from upstream import *
from ups_credit import ser
import pandas as pd, build_proxy as bp, warnings

warnings.filterwarnings('ignore')
Y = ROB + '/dl/'
fr = lambda k: pd.to_numeric(
    pd.read_csv(Y + 'fred/' + k + '.csv', index_col=0, parse_dates=True).iloc[:, 0], errors='coerce'
).dropna()
yh = lambda k, c='adj': pd.read_csv(Y + 'yahoo/' + k + '.csv', index_col=0, parse_dates=True)[c].astype(float)
fred = pd.DataFrame(
    {k: fr(k) for k in ('DEXUSEU', 'DEXJPUS', 'DFF', 'DTB4WK', 'DCPF3M', 'DTB3', 'BAA10Y', 'OVXCLS', 'GVZCLS')}
)
y1 = pd.DataFrame(
    {
        k: yh(k)
        for k in (
            'SPX',
            'EEM',
            'SPY',
            'N225',
            'HSI',
            'MOVE',
            'HYG',
            'IEF',
            'EMB',
            'EURUSD',
            'USDJPY',
            'AUDJPY',
            'COPPER',
        )
    }
)
y2 = pd.DataFrame(
    {k: yh(k) for k in ('FTSE', 'EMHY', 'IHYG_L', 'IEAC_L', 'IBGM_L', 'GBPUSD', 'EURJPY')}
    | {k + '_close': yh(k, 'close') for k in ('HYG', 'JNK')}
    | {k + '_vol': yh(k, 'volume') for k in ('HYG', 'JNK')}
)


def pc():
    L = []
    p = Y + 'cboe/cboe_old_equitypc.csv'
    ls = open(p).read().splitlines()
    h = next(i for i, l in enumerate(ls) if l.upper().startswith('DATE'))
    a = pd.read_csv(p, skiprows=h, skipinitialspace=True)
    a.columns = [c.strip().upper() for c in a.columns]
    a = a.set_index(pd.to_datetime(a.DATE, format='mixed'))[['CALL', 'PUT']]
    a.columns = ['equity_call', 'equity_put']
    for f in sorted(glob.glob(Y + 'cboe/json/*.json')):
        j = json.load(open(f))
        v = next((x for x in j.get('EQUITY OPTIONS', []) if x.get('name') == 'VOLUME'), None)
        if v:
            L.append((pd.Timestamp(f.split('/')[-1][:10]), float(v['call']), float(v['put'])))
    b = pd.DataFrame(L, columns=['d', 'equity_call', 'equity_put']).set_index('d').sort_index()
    a = a[a.index < b.index.min()]
    return pd.concat([a, b]).astype(float)


nan = pd.Series(dtype=float, index=pd.DatetimeIndex([]))
d = dict(
    fred=fred,
    y1=y1,
    y2=y2,
    pc=pc(),
    vstoxx=nan,
    VIX=pd.concat([fr('VIXCLS'), yh('VIX', 'close')[lambda s: s.index > fr('VIXCLS').index[-1]]]),
    SKEW=yh('SKEW', 'close'),
    OVX=nan,
    GVZ=nan,
    aaa10=nan,
    all10=nan,
    aaa3m=nan,
    eur_on=nan,
)
try:
    C = bp.build_components(d, fx='asof')
except Exception as e:
    print('构建失败', repr(e))
    raise
drop = [k for k, v in C.items() if len(v[0].dropna()) == 0]
print('缺的成分', drop)
C = {k: v for k, v in C.items() if k not in drop}
cal = pd.bdate_range(bp.START, d['VIX'].index.max())
cal = cal[cal.isin(d['VIX'].index) | cal.isin(y1.SPX.dropna().index)]
bp.LATE_1D = [x for x in bp.LATE_1D if x in C]
P = bp.asof(bp.to_panel(C, cal))
Z = bp.zscores(P, 'pit')


def pct(cols):
    g = Z[cols].mean(axis=1).where(Z[cols].notna().sum(axis=1) >= min(8, len(cols)))
    return g.rolling(756, min_periods=252).rank(pct=True) * 100


allc = list(Z.columns)
D = Data()
E = Engine(D)
U = Up(D)
G = U.gf
ref = G.pct


def ev(p):
    q = p.reindex(G.idx).ffill(limit=3)
    S = U.signals()
    S['gfsi'] = G.to_panel(D, UB, pct=q.round(0))
    b, r = G.events(UB, pct=q.round(0))
    return S, [str(x.date()) for x in b], [str(x.date()) for x in r]


s = lambda m: '年化%.1f%% 回撤%.1f%% 夏普%.3f' % (m['cagr'] * 100, m['mdd'] * 100, m['sharpe'])
p0 = pct(allc)
q = p0.reindex(G.idx)
e = (q - ref).dropna()
e = e[e.index >= '2010']
print(
    f'重建 {len(allc)} 成分 vs 发布分位：相关 {np.corrcoef(q[e.index],ref[e.index])[0,1]:.3f} 中位|差| {e.abs().median():.1f} 点 p95 {e.abs().quantile(.95):.1f}'
)
print('发布版', [str(x.date()) for x in G.events(UB)[0]], s(E.run()))
S, b, r = ev(p0)
print('重建版', b, r, s(E.run(S=S)))
print('--- 逐个去掉成分')
R = []
for c in allc:
    S, b2, r2 = ev(pct([x for x in allc if x != c]))
    m = E.run(S=S)
    R.append((c, m, b2))
R.sort(key=lambda x: x[1]['sharpe'])
for c, m, b2 in R[:4] + R[-2:]:
    print(f'  去掉 {c:24s}', s(m), '新增', sorted(set(b2) - set(b)), '消失', sorted(set(b) - set(b2)))
x = np.array([[m['sharpe'], m['mdd'], m['cagr']] for _, m, _ in R])
print(
    '  夏普范围 %.3f~%.3f 中位 %.3f；回撤最差 %.1f%%'
    % (x[:, 0].min(), x[:, 0].max(), np.median(x[:, 0]), x[:, 1].min() * 100)
)
rng = np.random.default_rng(20261222)
for fr_ in (0.3, 0.5):
    X = []
    n = []
    for _ in range(150):
        S, b2, _r = ev(pct(list(rng.choice(allc, int(round(len(allc) * (1 - fr_))), replace=False))))
        m = E.run(S=S)
        X.append([m['sharpe'], m['mdd'], m['cagr']])
        n.append(len(b2))
    X = np.array(X)
    print(
        f'随机去掉 {fr_:.0%} 成分 ×150：夏普中位 {np.median(X[:,0]):.3f} 5%~95% {np.quantile(X[:,0],.05):.3f}~{np.quantile(X[:,0],.95):.3f} 回撤最差 {X[:,1].min():.1%} 信号数 {min(n)}~{max(n)}'
    )
print('--- 用别的压力指数代替（同一规则）')
dd = pd.read_csv(UP + '/GFSI/output/web/daily.csv', index_col=0, parse_dates=True)
A = {
    '只用 VIX': d['VIX'],
    'OFR FSI': dd.ofr_z,
    'ECB CISS': dd.ciss_z,
    '圣路易斯 FSI(周,会修订)': dd.stl_z,
    'Baa−10Y': fr('BAA10Y').shift(1),
    'MOVE': yh('MOVE', 'close'),
    'CCC 利差': ser(UP + '/ccc-spread/data/ccc_oas.csv').shift(1),
}
from ups_credit import ser

for k, v in A.items():
    v = v.dropna()
    S, b2, r2 = ev((v.rolling(756, min_periods=252).rank(pct=True) * 100))
    print(f'  {k:22s}', s(E.run(S=S)), len(b2), '次；与发布版重合', len(set(b2) & set(b)))
S = U.signals()
G2 = dict(UB)
z = np.zeros(D.n, bool)
ret = G.px.pct_change(20) * 100
q = pd.Series(100.0, G.idx)
S2, b2, r2 = ev(q)
print('  不看压力，只要 20 日跌≥8%+趋势过滤', s(E.run(S=S2)), len(b2), b2)
