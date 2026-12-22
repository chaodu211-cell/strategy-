"""下载全部公开数据到 $EXETER_ROB/dl，并在 $EXETER_ROB/work/bw 里放一份带原始行情的 best-weights。

已经有的文件会跳过，可以反复跑。Yahoo 会修订最近几天的复权价，重新下载的结果会和报告里有极小的差别。
"""

import csv
import datetime as dt
import io
import json
import os
import shutil
import subprocess
import sys
import time
import urllib.parse
from concurrent.futures import ThreadPoolExecutor

import pandas as pd
import requests

from paths import ROB, UP

DL = ROB + '/dl'
UA = {'User-Agent': 'Mozilla/5.0'}
LAST = dt.date(2026, 12, 21)

YAHOO = """QQQ SOXX QLD TQQQ USD SOXL PSQ SQQQ BIL SPY SHY IEF TLT XLK SMH VGT IWM EFA EEM RSP HYG JNK EMB EMHY LQD
XLF XLE XLV XLI XLY XLP XLU XLB IBB OIH XHB XRT IYT IGV KRE KBE IYR VNQ GDX EWJ FXI EWZ MDY XBI ITB IYZ IYW EWG EWT
^NDX=NDX ^IXIC=IXIC ^SOX=SOX ^GSPC=SPX ^VIX=VIX ^IRX=IRX ^VIX3M=VIX3M ^SKEW=SKEW ^MOVE=MOVE ^FTSE=FTSE ^N225=N225
^HSI=HSI ^STOXX50E=SX5E IHYG.L=IHYG_L IEAC.L=IEAC_L IBGM.L=IBGM_L HG%3DF=COPPER JPY%3DX=USDJPY EURUSD%3DX=EURUSD
AUDJPY%3DX=AUDJPY EURJPY%3DX=EURJPY GBPUSD%3DX=GBPUSD
GLD UGL TYD UUP DBC TIP VFITX GC%3DF=GOLDF RYMFX AQMIX WTMF ABYIX PQTIX DBMF KMLM CTA BTAL""".split()
FRED = """DFF BAA10Y AAA10Y DGS2 DGS3MO DGS7 DGS10 DGS30 DTB3 DTB4WK DCPF3M DEXJPUS DEXUSEU OVXCLS GVZCLS VIXCLS SOFR IORB
NFCI STLFSI4 NASDAQCOM BAMLC0A0CM BAMLH0A3HYC IQ12260 WPU10210501""".split()


def get(url, tries=4):
    # FRED 会拒绝伪装成浏览器的请求头，其余站点反过来
    headers = None if 'stlouisfed' in url else UA
    for k in range(tries):
        try:
            r = requests.get(url, headers=headers, timeout=30)
            if r.status_code in (200, 403, 404):
                return r
        except requests.RequestException:
            pass
        time.sleep(2 + 3 * k)
    return None


def yahoo(item):
    sym, _, name = item.partition('=')
    path = f'{DL}/yahoo/{name or sym}.csv'
    if os.path.exists(path):
        return
    sym = urllib.parse.quote(urllib.parse.unquote(sym))
    url = f'https://query1.finance.yahoo.com/v8/finance/chart/{sym}?period1=-1000000000&period2=9999999999&interval=1d&events=div%2Csplit'
    r = get(url)
    if r is None or r.status_code != 200:
        return print('缺', item)
    j = r.json()['chart']['result'][0]
    q = j['indicators']['quote'][0]
    adj = j['indicators'].get('adjclose', [{}])[0].get('adjclose') or q['close']
    off = j['meta'].get('gmtoffset', 0)
    rows = {}
    for i, t in enumerate(j.get('timestamp') or []):
        if q['close'][i] is not None:
            day = (dt.datetime(1970, 1, 1) + dt.timedelta(seconds=t + off)).strftime('%Y-%m-%d')
            rows[day] = [q['open'][i], q['high'][i], q['low'][i], q['close'][i], adj[i], q['volume'][i]]
    with open(path, 'w') as f:
        f.write('date,open,high,low,close,adj,volume\n')
        for day in sorted(rows):
            f.write(day + ',' + ','.join('' if v is None else repr(v) for v in rows[day]) + '\n')


def save(url, path):
    if os.path.exists(path):
        return
    r = get(url)
    if r is None or r.status_code != 200:
        return print('缺', url)
    open(path, 'w').write(r.text)


def third_friday(y, m):
    d = dt.date(y, m, 1)
    return d + dt.timedelta((4 - d.weekday()) % 7 + 14)


def vx(month, days):
    """一个月度 VX 合约的逐日结算价。到期日 = 次月第三个周五往前 30 天，遇假日提前。"""
    y, m = month
    ny, nm = (y + 1, 1) if m == 12 else (y, m + 1)
    friday = third_friday(ny, nm)
    if str(friday) not in days and friday <= LAST:
        friday -= dt.timedelta(1)
    e = friday - dt.timedelta(30)
    while str(e) not in days and e <= LAST:
        e -= dt.timedelta(1)
    if os.path.exists(f'{DL}/vx/{e}.csv'):
        return
    new = 'https://cdn.cboe.com/data/us/futures/market_statistics/historical_data/VX/VX_{}.csv'
    urls = [new.format(e + dt.timedelta(k)) for k in (0, -1, 1, -7, 7)] if y >= 2013 else []
    if y <= 2013:
        old = f'https://cdn.cboe.com/resources/futures/archive/volume-and-price/CFE_{"FGHJKMNQUVXZ"[m - 1]}{y % 100:02d}_VX.csv'
        urls = [old] + urls
    for url in urls:
        r = get(url, 3)
        if r is None or r.status_code != 200 or 'Trade Date' not in r.text[:400]:
            continue
        out = {}
        for row in csv.DictReader(io.StringIO(r.text[r.text.index('Trade Date') :])):
            try:
                v, d = float(row['Settle'] or 0), row['Trade Date']
                d = str(dt.datetime.strptime(d, '%m/%d/%Y').date()) if '/' in d else d
            except (TypeError, ValueError):
                continue
            if v > 0:
                out[d] = v
        day = url.split('VX_')[-1][:10] if '/data/us/' in url else str(e)
        open(f'{DL}/vx/{day}.csv', 'w').write('\n'.join(f'{d},{v}' for d, v in sorted(out.items())) + '\n')
        return
    print('缺 VX', y, m, e)


def putcall(day):
    path = f'{DL}/cboe/json/{day}.json'
    if os.path.exists(path):
        return
    r = get(f'https://cdn.cboe.com/data/us/options/market_statistics/daily/{day}_daily_options', 3)
    if r is not None and r.status_code == 200 and r.text.strip().startswith('{'):
        open(path, 'w').write(r.text)


def main():
    for d in ('yahoo', 'fred', 'vx', 'cboe/json', 'pages'):
        os.makedirs(f'{DL}/{d}', exist_ok=True)
    with ThreadPoolExecutor(4) as ex:
        list(ex.map(yahoo, YAHOO))
        fred = 'https://fred.stlouisfed.org/graph/fredgraph.csv?id='
        list(ex.map(lambda s: save(fred + s, f'{DL}/fred/{s}.csv'), FRED))
    url = 'https://cdn.cboe.com/resources/options/volume_and_call_put_ratios/equitypc.csv'
    save(url, f'{DL}/cboe/cboe_old_equitypc.csv')
    days = set(pd.read_csv(f'{DL}/yahoo/SPY.csv').date)
    months = [(y, m) for y in range(2006, 2028) for m in range(1, 13)]
    months = [x for x in months if dt.date(2006, 9, 1) <= dt.date(*x, 1) <= dt.date(2027, 5, 1)]
    with ThreadPoolExecutor(6) as ex:
        list(ex.map(lambda x: vx(x, days), months))
        list(ex.map(putcall, pd.bdate_range('2019-10-07', LAST).strftime('%Y-%m-%d')))

    # best-weights 线上页面自带的历史（ERP 分项没有别的公开来源），只用来核对和补 ERP
    save('https://chaodu211-cell.github.io/best-weights/', f'{DL}/pages/best-weights.html')
    html = open(f'{DL}/pages/best-weights.html', encoding='utf-8').read()
    data, _ = json.JSONDecoder().raw_decode(html[html.rfind('{', 0, html.find('"generated_at"')) :])
    json.dump(data, open(f'{DL}/bw_live.json', 'w'), ensure_ascii=False)

    # 成分股原始行情：用 best-weights 自己的下载脚本，在副本里跑，不动原仓库
    bw = ROB + '/work/bw'
    if not os.path.exists(bw):
        shutil.copytree(UP + '/best-weights', bw)
    if not os.path.exists(bw + '/raw/_vix.csv'):
        subprocess.run([sys.executable, 'fetch_sp500.py', '--workers', '4'], cwd=bw, check=True)
        subprocess.run([sys.executable, 'fetch_vix_dgs10.py', '--years', '22'], cwd=bw, check=True)


if __name__ == '__main__':
    main()
