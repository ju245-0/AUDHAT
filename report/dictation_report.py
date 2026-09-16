from dataclasses import dataclass

from activities.dictation.notes import generate_info_processing_note
from activities.dictation.question_bank import load_question_bank
from activities.dictation.repository import load_session_trials
from activities.dictation.scoring import (
    TrialAttentionPoint,
    compute_memory_score,
    compute_sustained_attention_score,
)


@dataclass
class SessionSummary:
    """상담가 모드 세션 요약 화면에 필요한 값 (스펙 9)."""

    session_id: str
    total_trials: int
    total_words: int
    correct_rate: float
    omission_rate: float
    insertion_rate: float
    substitution_rate: float
    substitution_phonetic_rate: float
    substitution_semantic_rate: float
    substitution_unrelated_rate: float
    memory_score: float
    sustained_attention_score: float
    info_processing_note: str
    response_delay_raw_sec: list[float]  # 참고용 원자료 (점수 아님)
    session_elapsed_vs_error_rate: list[tuple[float, float]]  # 오류율 추세 그래프용
    trial_duration_by_index: list[tuple[int, float]]  # 문항별 소요시간 그래프용


def summarize_session(session_id: str) -> SessionSummary:
    trials = load_session_trials(session_id)
    sentences_by_id = {s.sentence_id: s for s in load_question_bank()}

    total_words = 0
    correct = omission = insertion = substitution = 0
    phonetic = semantic = unrelated = 0
    meaning_scores: list[float] = []
    position_ratios: list[float] = []
    attention_points: list[TrialAttentionPoint] = []
    response_delays: list[float] = []
    elapsed_vs_error: list[tuple[float, float]] = []
    duration_by_index: list[tuple[int, float]] = []

    for trial in trials:
        sentence = sentences_by_id[trial.sentence_id]
        n_words = len(sentence.words)
        total_words += n_words

        trial_omission = 0
        trial_substitution = 0
        for error in trial.word_level_errors:
            if error.error_type == "omission":
                omission += 1
                trial_omission += 1
            elif error.error_type == "insertion":
                insertion += 1
            elif error.error_type == "substitution":
                substitution += 1
                trial_substitution += 1
                if error.sub_type == "phonetic_similar":
                    phonetic += 1
                elif error.is_semantic_similar is True:
                    semantic += 1
                else:
                    unrelated += 1
            if error.relative_position_ratio is not None:
                position_ratios.append(error.relative_position_ratio)

        correct += n_words - trial_omission - trial_substitution
        meaning_scores.append(trial.sentence_meaning_score)

        trial_error_rate = (trial_omission + trial_substitution) / n_words if n_words else 0.0
        attention_points.append(
            TrialAttentionPoint(
                session_elapsed_time_sec=trial.session_elapsed_time_sec,
                error_rate=trial_error_rate,
                trial_duration_sec=trial.trial_duration_sec,
            )
        )
        response_delays.append(trial.response_delay_sec)
        elapsed_vs_error.append((trial.session_elapsed_time_sec, trial_error_rate))
        duration_by_index.append((trial.trial_index, trial.trial_duration_sec))

    substitution_denominator = substitution or 1

    return SessionSummary(
        session_id=session_id,
        total_trials=len(trials),
        total_words=total_words,
        correct_rate=(correct / total_words) if total_words else 0.0,
        omission_rate=(omission / total_words) if total_words else 0.0,
        insertion_rate=(insertion / total_words) if total_words else 0.0,
        substitution_rate=(substitution / total_words) if total_words else 0.0,
        substitution_phonetic_rate=phonetic / substitution_denominator,
        substitution_semantic_rate=semantic / substitution_denominator,
        substitution_unrelated_rate=unrelated / substitution_denominator,
        memory_score=compute_memory_score(meaning_scores, position_ratios),
        sustained_attention_score=compute_sustained_attention_score(attention_points),
        info_processing_note=generate_info_processing_note(phonetic, semantic),
        response_delay_raw_sec=response_delays,
        session_elapsed_vs_error_rate=elapsed_vs_error,
        trial_duration_by_index=duration_by_index,
    )
