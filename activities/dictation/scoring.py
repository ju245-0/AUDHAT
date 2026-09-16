from dataclasses import dataclass
from statistics import mean, pstdev

import numpy as np

from activities.dictation.schema import WordLevelError

# --- 4-4. 문장 의미 보존율 가중치 (조정 가능) ---
WEIGHT_CORRECT = 1.0
WEIGHT_PHONETIC_SIMILAR = 0.5
WEIGHT_SEMANTIC_SIMILAR = 0.7
WEIGHT_OTHER = 0.0  # 누락 / 추가 / 무관 변형


def compute_sentence_meaning_score(total_original_words: int, errors: list[WordLevelError]) -> float:
    """스펙 4-4. 상담가가 is_semantic_similar 를 갱신하면 이 함수를 다시 호출해 재계산한다."""
    if total_original_words <= 0:
        return 0.0

    consumed_original_slots = 0  # omission + substitution (원문 단어 1개를 소모하는 오류)
    phonetic_count = 0
    semantic_count = 0

    for error in errors:
        if error.error_type == "insertion":
            continue  # 원문에 없는 단어이므로 분모(원문 단어 수)에 영향 없음
        consumed_original_slots += 1
        if error.error_type == "substitution" and error.sub_type == "phonetic_similar":
            phonetic_count += 1
        elif error.is_semantic_similar is True:
            semantic_count += 1

    correct_count = total_original_words - consumed_original_slots
    weighted_sum = (
        correct_count * WEIGHT_CORRECT
        + phonetic_count * WEIGHT_PHONETIC_SIMILAR
        + semantic_count * WEIGHT_SEMANTIC_SIMILAR
    )
    return weighted_sum / total_original_words


# --- 청각 기억 점수 (스펙 7. MAIN) ---
# 문장 의미 보존율 평균에, 오류가 문장 뒷부분에 몰릴수록(작업기억 버퍼 붕괴 패턴) 감점을 적용한다.
MEMORY_SCORE_SCALE = 100.0
MEMORY_LATE_POSITION_THRESHOLD = 0.5  # 이 비율보다 뒤쪽에서 오류가 나면 "후반 편중"으로 간주
MEMORY_LATE_POSITION_PENALTY_WEIGHT = 40.0  # 후반 편중 정도(0~0.5) -> 최대 20점 감점


def compute_memory_score(
    sentence_meaning_scores: list[float],
    error_position_ratios: list[float],
) -> float:
    """청각 기억 점수. error_position_ratios 는 세션 내 모든 문항의 오류들 중
    relative_position_ratio 가 null 이 아닌 값들을 모아온 리스트(omission 제외)."""
    if not sentence_meaning_scores:
        return 0.0

    base = mean(sentence_meaning_scores) * MEMORY_SCORE_SCALE

    if error_position_ratios:
        avg_position = mean(error_position_ratios)
        late_bias = max(0.0, avg_position - MEMORY_LATE_POSITION_THRESHOLD)
        penalty = late_bias * MEMORY_LATE_POSITION_PENALTY_WEIGHT
    else:
        penalty = 0.0

    return max(0.0, min(MEMORY_SCORE_SCALE, base - penalty))


# --- 청각 지속적 주의력 점수 (스펙 7) ---
# 시간 경과(session_elapsed_time_sec)에 따라 오류율이 증가하는 추세(기울기)에 감점하고,
# 문항별 소요시간(trial_duration_sec)의 변동성이 크면 추가 감점한다.
SUSTAINED_ATTENTION_SCALE = 100.0
SUSTAINED_ATTENTION_TREND_PENALTY_WEIGHT = 100.0
SUSTAINED_ATTENTION_DURATION_CV_PENALTY_WEIGHT = 20.0


@dataclass
class TrialAttentionPoint:
    session_elapsed_time_sec: float
    error_rate: float  # 해당 문항의 (누락+추가+변형 단어 수) / 원문 단어 수
    trial_duration_sec: float


def _linear_slope(x: list[float], y: list[float]) -> float:
    if len(x) < 2 or len(set(x)) < 2:
        return 0.0
    slope, _intercept = np.polyfit(x, y, 1)
    return float(slope)


def compute_sustained_attention_score(points: list[TrialAttentionPoint]) -> float:
    if len(points) < 2:
        return SUSTAINED_ATTENTION_SCALE

    elapsed = [p.session_elapsed_time_sec for p in points]
    error_rates = [p.error_rate for p in points]
    durations = [p.trial_duration_sec for p in points]

    slope = _linear_slope(elapsed, error_rates)  # 오류율/초
    session_span = max(elapsed) - min(elapsed)
    total_drift = max(0.0, slope) * session_span  # 세션 동안 오류율이 늘어난 총량(대략치)
    trend_penalty = total_drift * SUSTAINED_ATTENTION_TREND_PENALTY_WEIGHT

    duration_mean = mean(durations)
    duration_cv = (pstdev(durations) / duration_mean) if duration_mean > 0 else 0.0
    duration_penalty = duration_cv * SUSTAINED_ATTENTION_DURATION_CV_PENALTY_WEIGHT

    score = SUSTAINED_ATTENTION_SCALE - trend_penalty - duration_penalty
    return max(0.0, min(SUSTAINED_ATTENTION_SCALE, score))
