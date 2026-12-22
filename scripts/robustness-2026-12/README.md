# Exeter 鲁棒性分析：脚本

结论见 [`report.md`](../../docs/robustness-2026-12/report.md)，事先写定的检验方案见 [`plan.md`](../../docs/robustness-2026-12/plan.md)。
优化方案见 [`optimize.md`](../../docs/robustness-2026-12/optimize.md)，它的候选和验收标准见 [`optimize-plan.md`](../../docs/robustness-2026-12/optimize-plan.md)。
少损失一点年化的办法见 [`improve.md`](../../docs/robustness-2026-12/improve.md)，它的候选和验收标准见 [`improve-plan.md`](../../docs/robustness-2026-12/improve-plan.md)。
这里的脚本只读 `strategy-` 和四个上游仓库，不改登记策略、账本和面板。

## 怎么跑

四个上游仓库（`best-weights`、`ccc-spread`、`GFSI`、`earnings-revision`）要和 `strategy-` 放在同一个目录下。

```bash
pip install numpy pandas scipy numba matplotlib requests
```

```bash
python3 fetch.py
```

```bash
python3 run_all.py
```

```bash
python3 tables.py && python3 figs.py
```

- `fetch.py` 下载公开数据；已有的文件会跳过。成分股原始行情由 best-weights 自己的脚本下载，在副本里跑，不动原仓库；这一步只在写报告时跑过一次，没有重测。
- `run_all.py` 按依赖跑全部检验，4 核约 32 分钟（报告部分约 14 分钟，优化方案 `opt_` 部分约 10 分钟，少损失年化 `imp_` 部分约 7 分钟），日志在 `$EXETER_ROB/work/logs/`。只跑几个：`python3 run_all.py c2 d456`（不会自动补跑依赖）。
- `tables.py` 和 `figs.py` 用结果文件重写 `docs/robustness-2026-12/` 里的 `tables.md`、`raw.txt`（各脚本的原始输出）和 `figs/`。图要用字体 WenQuanYi Zen Hei。
- `a7_panels`、`a7_gfsi`、`a7_ev2`、`e1_div` 读 git 历史或证据快照，浅克隆要先 `git fetch --unshallow`。

目录可以用环境变量改：

| 变量 | 含义 | 默认 |
|---|---|---|
| `EXETER_REPO` | 要检查的 `strategy-` 检出 | 本仓库 |
| `EXETER_UP` | 四个上游仓库所在的目录 | 本仓库的上一级 |
| `EXETER_ROB` | 下载的数据和中间结果（约 1 GB，不进仓库） | 上一级的 `exeter-rob` |

## 报告用的版本

| | |
|---|---|
| `strategy-` | `e6d442a`（数据到 2026-12-21） |
| `best-weights` / `ccc-spread` / `GFSI` / `earnings-revision` | `82f6dd7` / `ee444ba` / `f9175cd` / `26d3829` |
| Python 3.13.18 | numpy 2.5.3、pandas 3.0.5、scipy 1.18.1、numba 0.68.1、matplotlib 3.11.2 |
| Node | 22.24.0 |

随机种子都由 `20261222` 派生，同样的数据重跑得到同样的数字。数据更新以后重跑，数字会变：面板每天在长，Yahoo 也会修订复权价。

## 库

| 文件 | 内容 |
|---|---|
| `core.py` | Exeter 的独立实现，按规则重写，不调用网站引擎，参数全部外露 |
| `site.mjs` | 读网站自己的引擎和数据，供三个 `.mjs` 共用 |
| `ups_bw.py`、`ups_credit.py`、`vx.py` | 上游重算：红蓝黄点与 vix反转；CCC、BB、GFSI、盈利零点、长债；VIX 期货期限结构 |
| `upstream.py` | 把上游合在一起：给一组上游参数，得到引擎要的全部信号 |
| `stats.py` | PBO 与夏普 |

## 检验对应的脚本

| 方案编号 | 脚本 |
|---|---|
| A1 网站引擎复现 | `a1_dump.mjs` |
| A2 独立实现对数 | `a2_check`、`a2_random`（用到 `a2_variants.mjs`） |
| A3 行情，A4 合成 ETF | `a3`、`a4`、`a4b` |
| A5 上游从原始数据重算 | `bw_build`、`a5_bw`、`a5_credit`、`a5_vx`、`a5_ups`、`a5_all` |
| A6 截断重放 | `a6_bw`、`a6_rest` |
| A7 版本漂移 | `a7_panels`、`a7_gfsi`、`a7_ev2`、`a7_more` |
| B1、C1 单参数扰动 | `b_oat`（网格在 `docs/robustness-2026-12/grid.json`）、`b1c_parts` |
| B2 抽掉成分股 | `members_panel`、`b2_members`、`b2b_yellow` |
| B3 vix反转，B6 盈利零点，B7 长债，B8 换信用序列 | `b3678` |
| B4 CCC 与 BB 参数 | `b_oat` |
| B5 GFSI | `b5_gfsi` |
| B9 信号质量 | `b9_quality` |
| C2 联合扰动 | `c2_joint` |
| C3 模块，C4 事件，C5 时段，C6 执行 | `c3_ablate`、`c4_events`、`c5_time`、`c6_exec` |
| C7 换标的，C8 更长历史 | `c7_assets`、`c7b_tool`、`c8_long` |
| D1、D2 安慰剂 | `d12_placebo` |
| D3 数据挖掘校正 | `pool`、`d3_mine` |
| D4 PBO，D5 滚动重选，D6 DSR | `pool`、`d456` |
| D7 自助，D8 简单策略，D9 尾部 | `d7_boot`、`d89` |
| E1 账本 | `e1_replay.mjs`、`e1_compare`、`e1b_dec`、`e1_div` |
| E2 上游断更 | `e2_stale` |
| 方案外 | `b10_solo` 单族事件研究、`d1b_split` 标定窗前后、`x1_noise` 输入噪声、`x2_variants` 候选改法与折扣叠加、`x3_red` 红点前后差的来源、`x4_final` 未来几年的分布、`x5_facts` 候选改法在基准上的成绩与 CCC 断供、`x6_ccc_oos` CCC 规则样本外、`x7_gfsi_drop` GFSI 换成单纯跌幅规则 |

## 优化方案对应的脚本

| 内容 | 脚本 |
|---|---|
| 公共部分：几份目标取平均、五种情形、与直接减仓比 | `opt`、`opt_ens` |
| 候选逐条对照与验收 | `opt_single`、`opt_old`（1996–2006 年）、`opt_judge` |
| 取平均，三条一起 | `opt_ens`、`opt_combo` |
| 误差范围，好处来自哪些参数（方案外） | `opt_ci`、`opt_split` |
| 推荐版：再平衡带、最终检验、代价、零碎数字（方案外） | `opt_band`、`opt_rec`、`opt_rec_judge`、`opt_now`、`opt_facts` |
| 数据迟到时哪些天不用等（方案外） | `opt_late` |
| 只用已发布的数据能不能算出 16 套信号（方案外） | `opt_pub` |
| 和网站引擎对数 | `opt_check`、`opt_site`（用到 `opt_site.mjs`） |

`opt_now` 会重写 `docs/robustness-2026-12/optimize-sets.json`，种子固定，内容不变。

## 少损失一点年化：对应的脚本

| 内容 | 脚本 |
|---|---|
| 公共部分：前后两段分开抽、闲钱放别的资产 | `imp` |
| 写方案之前的摸底 | `imp_diag`、`imp_scan`（58 种改法） |
| 正式对照与验收，换种子复核 | `imp_main`、`imp_judge`（参数 `202`、`203`） |
| 1996–2006 年 | `imp_old` |
| 真实持仓逐日重放，各档系数的成绩、逐年、最新目标 | `imp_exact`、`imp_facts` |
| 黄金和国债单独看 1969–2006 年（方案外） | `imp_long` |

`python3 figs.py 6` 只画第 6 张图。
