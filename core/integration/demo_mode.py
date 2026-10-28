"""시연 모드의 저장 위치와 구분 표시(아직 시연 모드 자체는 없다: 로그인 화면에 연결하기 전까지 표시만 미리 만들어 둔다).

시연 모드를 만들 때는 테스트 모드(core/integration/test_mode.py)와 같은 방식으로 이 위치에 기록하고, 다음 표시를 남긴다:
- 하루 세션 기록(flow/)의 "mode": "demo"  (일반 = "daily", 테스트 = "test")
- 활동 결과 사본(result.json)의 "demo_mode": true  (테스트 기록은 "test_mode": true)
상담가 모드의 "시연 기록" 탭과 시연 추이 그래프는 이 위치와 표시만 읽는다. 일반·테스트 기록과 섞이지 않는다.
"""
from __future__ import annotations

from pathlib import Path

from core.integration.storage import DATA_DIR, IntegrationStore

FLOW_MODE = "demo"           # flow 세션 기록의 mode 값
RESULT_FLAG = "demo_mode"    # result.json의 표시 키
BANNER_TEXT = "시연 모드"
RECORD_LABEL = "(시연)"


def default_demo_root() -> Path:
    return DATA_DIR / "demo_mode"


def demo_store(root: Path | None = None) -> IntegrationStore:
    root = root or default_demo_root()
    return IntegrationStore(root / "data", root / "notes", root / "reviews")


def daily_dir(root: Path | None = None) -> Path:
    return (root or default_demo_root()) / "daily"
