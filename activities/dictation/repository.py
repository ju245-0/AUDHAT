import json
from pathlib import Path
from typing import Optional

from activities.dictation.question_bank import load_question_bank
from activities.dictation.schema import TrialRecord
from activities.dictation.scoring import compute_sentence_meaning_score

DEFAULT_SESSIONS_DIR = Path(__file__).resolve().parents[2] / "data" / "sessions"


def _session_path(session_id: str, base_dir: Path = DEFAULT_SESSIONS_DIR) -> Path:
    return base_dir / f"{session_id}.json"


def save_trial(trial: TrialRecord, base_dir: Path = DEFAULT_SESSIONS_DIR) -> None:
    """문항 1회 수행 결과를 세션 파일(JSON 배열)에 append 저장한다 (스펙 8)."""
    base_dir.mkdir(parents=True, exist_ok=True)
    path = _session_path(trial.session_id, base_dir)

    trials = load_session_trials(trial.session_id, base_dir) if path.exists() else []
    trials.append(trial)

    with open(path, "w", encoding="utf-8") as f:
        json.dump([t.to_dict() for t in trials], f, ensure_ascii=False, indent=2)


def load_session_trials(session_id: str, base_dir: Path = DEFAULT_SESSIONS_DIR) -> list[TrialRecord]:
    path = _session_path(session_id, base_dir)
    if not path.exists():
        return []
    with open(path, encoding="utf-8") as f:
        raw = json.load(f)
    return [TrialRecord.from_dict(item) for item in raw]


def apply_counselor_semantic_review(
    session_id: str,
    trial_index: int,
    word_id: str,
    is_semantic_similar: Optional[bool],
    base_dir: Path = DEFAULT_SESSIONS_DIR,
) -> TrialRecord:
    """상담가가 특정 단어의 '의미 유사' 여부를 체크(예/아니오/미정)하면 해당 오류를 갱신하고
    sentence_meaning_score(4-4)를 재계산해서 저장한다 (스펙 9). None은 '미정'으로 되돌리는 것."""
    trials = load_session_trials(session_id, base_dir)
    trial = next(t for t in trials if t.trial_index == trial_index)

    error = next(e for e in trial.word_level_errors if e.word_id == word_id)
    error.is_semantic_similar = is_semantic_similar

    overrides = trial.counselor_review.semantic_similar_overrides
    if is_semantic_similar is None:
        if word_id in overrides:
            overrides.remove(word_id)
    elif word_id not in overrides:
        overrides.append(word_id)
    trial.counselor_review.reviewed = True

    sentence = next(s for s in load_question_bank() if s.sentence_id == trial.sentence_id)
    trial.sentence_meaning_score = compute_sentence_meaning_score(len(sentence.words), trial.word_level_errors)

    with open(_session_path(session_id, base_dir), "w", encoding="utf-8") as f:
        json.dump([t.to_dict() for t in trials], f, ensure_ascii=False, indent=2)

    return trial
