"""legacy_python의 채점 설정을 웹 앱용 JSON으로 옮긴다 (src/config/).

- audhat_config.yaml -> scoring.json (YAML을 JSON으로 변환)
- constructs / activity_indicators / normalization / construct_weights는 JSON 그대로 복사
- 실제 가중치(construct_weights.json)는 전부 0이어야 한다. 0이 아닌 값이 있으면 멈춘다.

실행: .venv-v2\\Scripts\\python.exe tools\\py\\export_config.py   (읽기 전용: legacy_python은 수정하지 않는다)
"""
import json
import shutil
import sys
from pathlib import Path

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[2]
LEGACY = ROOT / "legacy_python"
sys.path.insert(0, str(LEGACY))

from core.scoring import yaml_compat  # noqa: E402
from core.scoring.engine import config_path  # noqa: E402

OUT = ROOT / "src" / "config"
OUT.mkdir(parents=True, exist_ok=True)

raw = yaml_compat.load_file(config_path())
(OUT / "scoring.json").write_text(json.dumps(raw, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")

for name in ("constructs.json", "activity_indicators.json", "normalization.json", "construct_weights.json"):
    shutil.copyfile(LEGACY / "config" / name, OUT / name)

weights = json.loads((OUT / "construct_weights.json").read_text(encoding="utf-8"))["weights"]
nonzero = [(a, k, e, v) for a, cells in weights.items() for k, row in cells.items() for e, v in row.items() if v]
if nonzero:
    sys.exit(f"실제 가중치에 0이 아닌 값이 {len(nonzero)}개 있다. 확정 전에는 전부 0이어야 한다: {nonzero[:3]}")
print("옮김:", sorted(p.name for p in OUT.iterdir()), "| 실제 가중치 값 모두 0 확인")
