from __future__ import annotations

from dataclasses import asdict, dataclass, field
from typing import Literal, Optional

PosRole = Literal["modifier", "head"]
ErrorType = Literal["omission", "insertion", "substitution"]
SubstitutionSubType = Literal["phonetic_similar", "semantic_similar", "unrelated"]


@dataclass
class Word:
    """문제 은행 문장의 단어 1개 (사전 태깅됨)."""

    word_id: str
    surface_form: str
    pos_role: PosRole
    phonetic_neighbors: list[str] = field(default_factory=list)
    semantic_neighbors: list[str] = field(default_factory=list)

    def to_dict(self) -> dict:
        return asdict(self)

    @staticmethod
    def from_dict(data: dict) -> "Word":
        return Word(
            word_id=data["word_id"],
            surface_form=data["surface_form"],
            pos_role=data["pos_role"],
            phonetic_neighbors=data.get("phonetic_neighbors", []),
            semantic_neighbors=data.get("semantic_neighbors", []),
        )


@dataclass
class Sentence:
    """문제 은행의 문장 1개."""

    sentence_id: str
    text: str
    difficulty: int
    words: list[Word]

    def to_dict(self) -> dict:
        return {
            "sentence_id": self.sentence_id,
            "text": self.text,
            "difficulty": self.difficulty,
            "words": [w.to_dict() for w in self.words],
        }

    @staticmethod
    def from_dict(data: dict) -> "Sentence":
        return Sentence(
            sentence_id=data["sentence_id"],
            text=data["text"],
            difficulty=data["difficulty"],
            words=[Word.from_dict(w) for w in data["words"]],
        )


@dataclass
class WordLevelError:
    """word_level_errors 배열의 원소 1개. 정반응은 이 목록에 포함하지 않는다."""

    word_id: Optional[str]
    surface_form: Optional[str]
    pos_role: Optional[PosRole]
    error_type: ErrorType
    response_form: Optional[str] = None
    sub_type: Optional[SubstitutionSubType] = None
    is_semantic_similar: Optional[bool] = None
    relative_position_ratio: Optional[float] = None

    def to_dict(self) -> dict:
        return asdict(self)

    @staticmethod
    def from_dict(data: dict) -> "WordLevelError":
        return WordLevelError(**data)


@dataclass
class CounselorReview:
    reviewed: bool = False
    semantic_similar_overrides: list[str] = field(default_factory=list)
    """의미 유사로 체크된 word_id 목록. is_semantic_similar 재계산의 기준이 된다."""

    def to_dict(self) -> dict:
        return asdict(self)

    @staticmethod
    def from_dict(data: dict) -> "CounselorReview":
        return CounselorReview(
            reviewed=data.get("reviewed", False),
            semantic_similar_overrides=data.get("semantic_similar_overrides", []),
        )


@dataclass
class TrialRecord:
    """문항 1회 수행에 대한 저장 스키마 (스펙 8번)."""

    session_id: str
    user_id: str
    sentence_id: str
    trial_index: int
    session_elapsed_time_sec: float
    trial_duration_sec: float
    response_delay_sec: float
    original_text: str
    stt_text: str
    word_level_errors: list[WordLevelError]
    sentence_meaning_score: float
    counselor_review: CounselorReview = field(default_factory=CounselorReview)

    def to_dict(self) -> dict:
        return {
            "session_id": self.session_id,
            "user_id": self.user_id,
            "sentence_id": self.sentence_id,
            "trial_index": self.trial_index,
            "session_elapsed_time_sec": self.session_elapsed_time_sec,
            "trial_duration_sec": self.trial_duration_sec,
            "response_delay_sec": self.response_delay_sec,
            "original_text": self.original_text,
            "stt_text": self.stt_text,
            "word_level_errors": [e.to_dict() for e in self.word_level_errors],
            "sentence_meaning_score": self.sentence_meaning_score,
            "counselor_review": self.counselor_review.to_dict(),
        }

    @staticmethod
    def from_dict(data: dict) -> "TrialRecord":
        return TrialRecord(
            session_id=data["session_id"],
            user_id=data["user_id"],
            sentence_id=data["sentence_id"],
            trial_index=data["trial_index"],
            session_elapsed_time_sec=data["session_elapsed_time_sec"],
            trial_duration_sec=data["trial_duration_sec"],
            response_delay_sec=data["response_delay_sec"],
            original_text=data["original_text"],
            stt_text=data["stt_text"],
            word_level_errors=[WordLevelError.from_dict(e) for e in data["word_level_errors"]],
            sentence_meaning_score=data["sentence_meaning_score"],
            counselor_review=CounselorReview.from_dict(data.get("counselor_review", {})),
        )
