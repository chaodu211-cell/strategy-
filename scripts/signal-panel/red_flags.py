"""按 best-weights 现行模型重算实心/空心红点（strategy- 历史信号输入用）。

用法：python3 scripts/signal-panel/red_flags.py <best-weights 目录> <输出.json>
读 best-weights 已提交的 data_alt.json（红点温度全历史）和 _信号快照.csv；
门槛规则直接调用 best-weights 的 alt_engine，不在这里重写。快照覆盖的日期以快照为准（与 strategy- 每日读数一致）。
"""
import csv, json, sys
import numpy as np, pandas as pd

bw, out = sys.argv[1], sys.argv[2]
sys.path.insert(0, bw)
import alt_engine as A  # noqa: E402

d = json.load(open(f"{bw}/data_alt.json"))
s = d["series"]
ta = pd.Series([np.nan if x is None else x for x in s["temperature_sell"]], index=pd.to_datetime(s["dates"]), dtype=float)
t3 = ta.rolling(A.ALT_PERSIST, min_periods=A.ALT_PERSIST).min()
hot = (t3 > A.red_threshold(ta)).fillna(False)
hot_ad = (t3 > t3.shift(1).rolling(A.AD_WIN, min_periods=A.AD_MINP).quantile(1 - A.ALT_DESIGN_RATE)).fillna(False)
snap = {r["日期"]: r for r in csv.DictReader(open(f"{bw}/_信号快照.csv", encoding="utf-8"))}
rows = {}
for i, day in enumerate(s["dates"]):
    r = {"red": bool(hot.iloc[i]), "red_ad": bool(hot_ad.iloc[i]), "temp": None if np.isnan(ta.iloc[i]) else float(ta.iloc[i])}
    if day in snap:
        sr = snap[day]
        r.update(red=sr["实心红点"] == "1", red_ad=sr["空心红点"] == "1")
        if sr["红点温度"]:
            r["temp"] = float(sr["红点温度"])
    rows[day] = r
json.dump({"as_of": d["as_of"], "rows": rows}, open(out, "w"))
print(f"红点 {sum(r['red'] for r in rows.values())} 天，空心红点 {sum(r['red_ad'] for r in rows.values())} 天，至 {d['as_of']}")
