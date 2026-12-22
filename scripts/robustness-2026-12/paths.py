"""三个目录，都能用环境变量改。

EXETER_REPO  要检查的 strategy- 检出（默认：本仓库）
EXETER_UP    四个上游仓库所在的目录（默认：本仓库的上一级）
EXETER_ROB   下载的数据和中间结果放哪里（默认：上一级的 exeter-rob，约 1 GB，不进仓库）
"""

import os
from pathlib import Path

REPO = os.environ.get("EXETER_REPO", str(Path(__file__).resolve().parents[2]))
UP = os.environ.get("EXETER_UP", str(Path(REPO).parent))
ROB = os.environ.get("EXETER_ROB", str(Path(REPO).parent / "exeter-rob"))
