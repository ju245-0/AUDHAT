"""채점 기록 저장 계층.

세션 폴더(data/{user}/{date}/{activity}/ 또는 테스트 저장소)에 두 파일을 둔다:
- scoring.json: 원자료 + 엔진이 자동 분류한 결과(원본 그대로) + config 버전 + 음원 팩 ID·버전. 한 번 쓰면 덮어쓰지 않는다.
- scoring_corrections.json: 상담가 정정(별도 파일, 추가만 하고 지우지 않는다). 가장 최근 정정이 항목의 유효값이다.
"""
from __future__ import annotations

import json
import os
import tempfile
from datetime import datetime
from pathlib import Path

RECORD_FILE = "scoring.json"
CORRECTIONS_FILE = "scoring_corrections.json"
KINDS = ("set_outcome", "confirm_hold", "revoke")


class RecordExists(FileExistsError):
    pass


def _write_json(path: Path, payload) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=str(path.parent), suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(payload, handle, ensure_ascii=False, indent=2)
        os.replace(tmp, path)
    except Exception:
        if os.path.exists(tmp):
            os.unlink(tmp)
        raise


def save_record(folder: Path, record: dict) -> Path:
    """원본 기록은 한 번만 쓴다(정정이나 재저장으로 원본을 바꾸지 않는다)."""
    path = Path(folder) / RECORD_FILE
    if path.exists():
        raise RecordExists(str(path))
    _write_json(path, record)
    return path


def load_record(folder: Path) -> dict | None:
    path = Path(folder) / RECORD_FILE
    return json.loads(path.read_text(encoding="utf-8")) if path.exists() else None


def load_correction_log(folder: Path) -> list[dict]:
    path = Path(folder) / CORRECTIONS_FILE
    if not path.exists():
        return []
    return json.loads(path.read_text(encoding="utf-8")).get("log", [])


def add_correction(folder: Path, *, item: str, kind: str, codes: list[str] | None = None, note: str = "", by: str = "counselor",
                   now: datetime | None = None) -> dict:
    """정정 1건을 기록에 추가한다(원본 scoring.json은 건드리지 않는다)."""
    if kind not in KINDS:
        raise ValueError(f"kind must be one of {KINDS}")
    log = load_correction_log(folder)
    entry = {"id": len(log) + 1, "item": item, "kind": kind, "codes": list(codes or []), "note": note, "by": by,
             "at": (now or datetime.now()).isoformat()}
    log.append(entry)
    _write_json(Path(folder) / CORRECTIONS_FILE, {"schema": "audhat-scoring-corrections/1", "log": log})
    return entry


def effective_corrections(log: list[dict]) -> list[dict]:
    """항목마다 가장 최근 정정만 남기고, 철회(revoke)된 항목은 뺀다."""
    latest: dict[tuple[str, str], dict] = {}
    for entry in log:
        key = (entry["item"], "hold" if entry["kind"] == "confirm_hold" else "outcome")
        if entry["kind"] == "revoke":
            latest.pop((entry["item"], "outcome"), None)
            latest.pop((entry["item"], "hold"), None)
            continue
        latest[key] = entry
    return list(latest.values())
