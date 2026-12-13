# 历史信号输入（public/custom-inputs.json）

自定义回测读的历史信号是一份冻结的输入：2007 年起的红点、蓝点、黄点、CCC 信号和读数，到 2026-10-22 为止；之后的交易日由每日跟踪从上游页面拉取后接在后面（`public/daily-live.json` 的 `customHistory`）。

上游改了规则以后，新交易日自动用新规则，但冻结的历史不会自己变。要让回测和以后实际执行的规则一致，就得重算这份历史。

## 2026-12-13 重算

- **红点、空心红点**：按 best-weights 现行模型（2026-11-12 重标的红点温度；实心红点门槛 2026-12-12 起改为滚动 5 年分位）。实心红点变了 145 天，空心红点 49 天。滚动门槛要 504 个交易日才有值，所以 2009-07 以前没有实心红点（原输入那段也没有）。
- **CCC**：按 ccc-spread 现行规则（见顶与高于线用 180–220 日五条均线的平均）。见顶变了 6 天，高于线 14 天；压力与见底不变。重算前先用旧参数复算，与原输入 2007 年起逐日一致。
- 2026-09-29 起 best-weights 有每日快照的日子，以快照为准（与每日跟踪一致）。
- 2026-10-23 以后已经接上的交易日不动：它们是当天实际发布并已入账的读数。
- 跟踪中的 Exeter 在 2026-10-23 之后的每日目标与旧输入完全相同，账本不受影响。
- 回测数字会变：设置 11 由 99.3% / −38.4% / 1.602 变为 91.1% / −38.3% / 1.544（红点约 −7pp，CCC 约 −1pp）。登记记录里的指标是当时在旧输入上核对的，保持原样。
- 测试里写死的历史回测值按输入版本区分：旧输入用原值，新输入用 2026-12-13 重算后的值。

## 以后怎么重算

```bash
python3 scripts/signal-panel/red_flags.py ../best-weights /tmp/red.json
node scripts/signal-panel/rebuild.mjs --red /tmp/red.json --ccc ../ccc-spread --check-only
node scripts/signal-panel/rebuild.mjs --red /tmp/red.json --ccc ../ccc-spread
```

先用 `--check-only` 看变了哪些天；上游规则没变时应当显示"无变化"。正式写入会同时更新 `seed-assets/public__custom-inputs.json.gz` 和 `public/daily-live.json` 里的输入哈希；之后要给按输入版本区分的测试补上新值，跑全部测试，再重跑鲁棒性检验。
