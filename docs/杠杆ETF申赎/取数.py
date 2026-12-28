# 下载 ProShares 历史净值文件，整理成 信号.py 要的格式。用法: python3 取数.py <原始目录> <输出目录> [--download]
# 份额 = 规模 ÷ 净值。文件里的「Shares Outstanding (000)」按后来的并股还原过再取整，早年的做空基金会被舍入成 0，不能直接用。
import sys, os, time, subprocess
import pandas as pd
FUNDS = 'QLD TQQQ SSO UPRO DDM UDOW UWM URTY USD QID SQQQ SDS SPXU DXD SDOW TWM SRTY SSG'.split()
raw, out = sys.argv[1:3]; os.makedirs(raw, exist_ok=True); os.makedirs(out, exist_ok=True)
for s in FUNDS:
    p = f'{raw}/{s}.csv'
    if '--download' in sys.argv:
        subprocess.run(['curl', '-sSfL', '-m', '60', '-A', 'Mozilla/5.0', '-o', p, f'https://accounts.profunds.com/etfdata/ByFund/{s}-historical_nav.csv'], check=True); time.sleep(.5)
    d = pd.read_csv(p); d['date'] = pd.to_datetime(d['Date'], format='%m/%d/%Y'); d = d.drop_duplicates('date').sort_values('date')
    aum = d['Assets Under Management']; bad = ~(aum > 0) | ~(d.NAV > 0)
    if bad.any(): print(s, '规模或净值不为正的日子', d.date[bad].dt.strftime('%Y-%m-%d').tolist()[:10], int(bad.sum()))
    pd.DataFrame({'date': d.date.dt.strftime('%Y-%m-%d'), 'nav': d.NAV, 'shares': aum / d.NAV})[~bad].to_csv(f'{out}/{s}.csv', index=False)
