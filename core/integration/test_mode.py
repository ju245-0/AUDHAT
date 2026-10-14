"""테스트 모드: 개발·점검용. 켜는 방법은 실행 인자 --test-mode 또는 환경변수 AUDHAT_TEST_MODE=1뿐이고 UI에 켜는 버튼은 없다.

테스트 모드의 모든 기록(활동 결과 사본, 활동 원본 세션, planner/선호 상태, 기분·참여 자기보고, 하루 요약)은
data/test_mode/ 아래 별도 위치에 저장된다. 일반 모드 저장소에는 어떤 파일도 만들거나 바꾸지 않는다
(결과 게이트의 대기 상태 파일 포함). 결과 사본에는 test_mode=true, partial, completed_trials가 들어가고,
ReportRepository는 기본적으로 테스트 기록을 조회하지 않는다(일반 상담가 리포트·전체 탭·추이·내보내기에서 제외).
"""
from __future__ import annotations

import os
import sys
from pathlib import Path
from typing import Mapping, Sequence

from core.integration.registry import ActivityRegistry
from core.integration.storage import DATA_DIR, NOTES_DIR, REVIEWS_DIR, IntegrationStore

TEST_MODE_FLAG = "--test-mode"
TEST_MODE_ENV = "AUDHAT_TEST_MODE"
BANNER_TEXT = "테스트 모드"
RECORD_LABEL = "(테스트·부분)"  # 끝까지 하지 않은 테스트 기록의 표시 라벨
FULL_RECORD_LABEL = "(테스트)"  # 끝까지 한 테스트 기록
_TRUE = {"1", "true", "yes", "on"}


def is_test_mode(argv: Sequence[str] | None = None, env: Mapping[str, str] | None = None) -> bool:
    argv = sys.argv if argv is None else argv
    env = os.environ if env is None else env
    if TEST_MODE_FLAG in argv or str(env.get(TEST_MODE_ENV, "")).strip().lower() in _TRUE:
        return True
    return _config_enabled()


def _config_enabled() -> bool:
    """채점 config(audhat_config.yaml)의 test_mode.enabled가 true면 켠다(설계안: 테스트 모드는 config에서 켜고 끔)."""
    try:
        from core.scoring.engine import load_config

        return bool((load_config().get("test_mode") or {}).get("enabled"))
    except Exception:  # noqa: BLE001 - config를 못 읽으면 일반 모드
        return False


def default_test_root() -> Path:
    return DATA_DIR / "test_mode"


def test_store(root: Path | None = None) -> IntegrationStore:
    root = root or default_test_root()
    return IntegrationStore(root / "data", root / "notes", root / "reviews")


def daily_dir(root: Path | None = None) -> Path:
    return (root or default_test_root()) / "daily"


def build_test_registry(store: IntegrationStore, root: Path | None = None) -> ActivityRegistry:
    """활동 원본 세션 파일도 data/test_mode/ 아래로 보내는 레지스트리."""
    from core.integration.bootstrap import build_registry

    root = root or default_test_root()
    return build_registry(
        store=store,
        dictation={"sessions_dir": root / "activity_sessions" / "dictation"},
        recall_answer={"sessions_dir": root / "activity_sessions" / "recall_answer"},
        cheonggi_baekgi={"sessions_dir": root / "activity_sessions" / "cheonggi_baekgi"},
        voice_response={"sessions_dir": root / "activity_sessions" / "voice_reaction"},
    )


def record_label(test_mode: bool, partial: bool) -> str:
    if not test_mode:
        return ""
    return RECORD_LABEL if partial else FULL_RECORD_LABEL
