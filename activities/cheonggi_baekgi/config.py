import hashlib
import json
from pathlib import Path

ACTIVITY_ID = "cheonggi_baekgi"

BLOCKS = 3
TRIALS_PER_BLOCK = 10
PRACTICE_TRIALS = 2
PRACTICE_ITEMS = ("F1,J2", "~F1,J2")  # 고정 연습 문항(긍정, 부정). 본 풀에서는 제외

PRACTICE_FEEDBACK = True  # [가정]
PRACTICE_FEEDBACK_MS = 3000  # [가정]
ITI_MS = 1000  # [가정]
MIN_RESPONSE_S = 5  # [가정]
END_IDLE_MS = 2000  # [가정]
MAX_RESPONSE_S = 8  # [가정]
MARKER_WINDOW_MS = 200  # [가정]
RTV_MIN_N = 10  # [가정]
RT_CORRECT_ONLY = True

# 물리 키(위치) 기준. 입력 진단(2026-10-08, 한글·영문 모드)으로 scan code 일치 확인.
# 가상 키 코드는 보조 판정(한글 모드 0xE5는 진단에서 관측되지 않음).
KEY_MAP_VERIFIED = True  # 입력 진단 결과(한글·영문 모드 모두 scan code 일치)로 확인됨
KEY_MAP = {
    "F": {"scan": 0x21, "vk": 0x46},
    "J": {"scan": 0x24, "vk": 0x4A},
    "SPACE": {"scan": 0x39, "vk": 0x20},
}

# 받아 말하기(main.py)와 동일한 TTS 설정. EdgeTTS 래퍼에는 pitch가 없어 기본값을 기록한다.
TTS_VOICE = "ko-KR-InJoonNeural"
TTS_RATE = "+0%"
TTS_PITCH = "+0Hz"

SCORING_VERSION = "cb-0.2"

REPO_ROOT = Path(__file__).resolve().parents[2]
SESSIONS_DIR = REPO_ROOT / "data" / "cheonggi_baekgi" / "sessions"
AUDIO_DIR = REPO_ROOT / "data" / "cheonggi_baekgi" / "audio"
MANIFEST_PATH = REPO_ROOT / "data" / "cheonggi_baekgi" / "manifest.json"

# snapshot/해시에 포함되는 설정 이름(경로는 환경 의존이라 제외).
CONFIG_KEYS = (
    "ACTIVITY_ID", "BLOCKS", "TRIALS_PER_BLOCK", "PRACTICE_TRIALS", "PRACTICE_ITEMS",
    "PRACTICE_FEEDBACK", "PRACTICE_FEEDBACK_MS", "ITI_MS", "MIN_RESPONSE_S", "END_IDLE_MS",
    "MAX_RESPONSE_S", "MARKER_WINDOW_MS", "RTV_MIN_N", "RT_CORRECT_ONLY", "KEY_MAP_VERIFIED", "KEY_MAP",
    "TTS_VOICE", "TTS_RATE", "TTS_PITCH", "SCORING_VERSION",
)


def _positive_int(value) -> bool:
    return isinstance(value, int) and not isinstance(value, bool) and value > 0


def _non_negative_number(value) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and value >= 0


def _positive_number(value) -> bool:
    return _non_negative_number(value) and value > 0


def _bool(value) -> bool:
    return isinstance(value, bool)


def _non_empty_str(value) -> bool:
    return isinstance(value, str) and bool(value.strip())


def _practice_items(value) -> bool:
    return isinstance(value, tuple) and all(_non_empty_str(item) for item in value)


def _key_map(value) -> bool:
    if not isinstance(value, dict) or set(value) != {"F", "J", "SPACE"}:
        return False
    for entry in value.values():
        if not isinstance(entry, dict) or set(entry) != {"scan", "vk"}:
            return False
        if not all(isinstance(code, int) and not isinstance(code, bool) and code > 0 for code in entry.values()):
            return False
    scans = [entry["scan"] for entry in value.values()]
    return len(set(scans)) == len(scans)


_RULES = {
    "ACTIVITY_ID": (_non_empty_str, "non-empty string"),
    "BLOCKS": (_positive_int, "positive integer"),
    "TRIALS_PER_BLOCK": (_positive_int, "positive integer"),
    "PRACTICE_TRIALS": (lambda v: isinstance(v, int) and not isinstance(v, bool) and v >= 0, "integer >= 0"),
    "PRACTICE_ITEMS": (_practice_items, "tuple of non-empty strings"),
    "PRACTICE_FEEDBACK": (_bool, "bool"),
    "PRACTICE_FEEDBACK_MS": (_non_negative_number, "number >= 0"),
    "ITI_MS": (_non_negative_number, "number >= 0"),
    "MIN_RESPONSE_S": (_positive_number, "positive number"),
    "END_IDLE_MS": (_positive_number, "positive number"),
    "MAX_RESPONSE_S": (_positive_number, "positive number"),
    "MARKER_WINDOW_MS": (_non_negative_number, "number >= 0"),
    "RTV_MIN_N": (_positive_int, "positive integer"),
    "RT_CORRECT_ONLY": (_bool, "bool"),
    "KEY_MAP_VERIFIED": (_bool, "bool"),
    "KEY_MAP": (_key_map, "dict F/J/SPACE -> {scan, vk} with distinct positive ints"),
    "TTS_VOICE": (_non_empty_str, "non-empty string"),
    "TTS_RATE": (_non_empty_str, "non-empty string"),
    "TTS_PITCH": (_non_empty_str, "non-empty string"),
    "SCORING_VERSION": (_non_empty_str, "non-empty string"),
}


def validate_config(overrides: dict | None = None) -> None:
    """누락·잘못된 타입/값이면 어떤 키가 왜 틀렸는지 ValueError로 알린다. overrides는 테스트용."""
    values = {name: globals().get(name) for name in CONFIG_KEYS}
    if overrides:
        values.update(overrides)
    missing = [name for name in CONFIG_KEYS if values.get(name) is None]
    if missing:
        raise ValueError(f"config keys missing: {', '.join(missing)}")
    for name in CONFIG_KEYS:
        check, expected = _RULES[name]
        if not check(values[name]):
            raise ValueError(f"config {name}={values[name]!r} is invalid (expected {expected})")
    if values["MIN_RESPONSE_S"] > values["MAX_RESPONSE_S"]:
        raise ValueError("config MIN_RESPONSE_S must not exceed MAX_RESPONSE_S")
    if len(values["PRACTICE_ITEMS"]) != values["PRACTICE_TRIALS"]:
        raise ValueError("config PRACTICE_ITEMS length must equal PRACTICE_TRIALS")


def config_snapshot(overrides: dict | None = None) -> dict:
    validate_config(overrides)
    values = {name: globals()[name] for name in CONFIG_KEYS}
    if overrides:
        values.update(overrides)
    return {name: _jsonable(values[name]) for name in CONFIG_KEYS}


def config_snapshot_id(overrides: dict | None = None) -> str:
    payload = json.dumps(config_snapshot(overrides), ensure_ascii=False, sort_keys=True)
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:16]


def _jsonable(value):
    if isinstance(value, tuple):
        return [_jsonable(item) for item in value]
    if isinstance(value, dict):
        return {key: _jsonable(item) for key, item in value.items()}
    return value
