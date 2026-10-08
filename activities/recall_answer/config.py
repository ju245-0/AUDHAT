from pathlib import Path

BLOCKS_PER_SESSION = 2  # prototype: 세션에서 진행하는 블록 수 (문제은행 앞쪽 이야기부터 사용)
BANK_STORY_COUNT = 5  # 문제은행에 들어 있는 이야기 수
QUESTIONS_PER_BLOCK = 2
ANSWER_WINDOW_S = 10
AUTO_CUT = True
LATE_WINDOW_ENABLED = False
SHOW_PLAYBAR = True
GAP_STORY_TO_QUESTION_MS = 1000

CORRECT_SCORE = 1.0
PARTIAL_SCORE = 0.5
ERROR_SCORE = 0.0
SCORING_VERSION = "rc-0.1"

SPELLING_SIMILAR_MAX_DIST = 2
SPELLING_SIMILAR_MAX_RATIO = 0.34
INPUT_ERROR_MAX_DIST = 1

CONTAINS_MATCH_ENABLED = True
CONTAINS_MATCH_MIN_LEN = 2
CONTAINS_MATCH_FLAG = "contains_accepted"

DONT_KNOW_ANSWERS = frozenset(
    {
        "모름",
        "모르겠어요",
        "모르겠습니다",
        "기억안나요",
        "기억이안나요",
        "기억나지않아요",
        "생각안나요",
        "잘모르겠어요",
    }
)

REPO_ROOT = Path(__file__).resolve().parents[2]
QUESTION_BANK_PATH = REPO_ROOT / "data" / "recall_answer" / "question_bank.json"
AUDIO_DIR = REPO_ROOT / "data" / "recall_answer" / "audio"
AUDIO_EXTENSION = ".mp3"
STORY_START_SIGNAL_HZ = 880
QUESTION_START_SIGNAL_HZ = 1320
CONTENT_START_SIGNAL_DURATION_MS = 160
SESSIONS_DIR = REPO_ROOT / "data" / "recall_answer" / "sessions"

def config_snapshot_id() -> str:
    """Deterministic id of the scoring/timing configuration (same config -> same id)."""
    import hashlib
    import json

    snapshot = {
        name: sorted(value) if isinstance(value, frozenset) else value
        for name, value in sorted(globals().items())
        if name.isupper() and isinstance(value, (bool, int, float, str, frozenset))
        and name not in {"REPO_ROOT"}
    }
    payload = json.dumps(snapshot, ensure_ascii=False, sort_keys=True)
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:16]
