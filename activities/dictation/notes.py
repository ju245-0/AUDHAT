# 청각 정보 처리 영역은 점수화하지 않고 규칙 기반 서술형 메모만 생성한다 (스펙 7).
HIGH_PHONETIC_RATIO_THRESHOLD = 0.7
LOW_PHONETIC_RATIO_THRESHOLD = 0.3


def generate_info_processing_note(phonetic_similar_count: int, semantic_similar_count: int) -> str:
    total = phonetic_similar_count + semantic_similar_count
    if total == 0:
        return "발음 유사 및 의미 유사로 분류된 변형 오류가 없어 판단할 근거가 부족합니다."

    phonetic_ratio = phonetic_similar_count / total

    if phonetic_ratio >= HIGH_PHONETIC_RATIO_THRESHOLD:
        return "발음 유사 오류 비중이 높음 -> 청각 지각(음운 처리) 단계에서의 어려움이 시사됨."
    if phonetic_ratio <= LOW_PHONETIC_RATIO_THRESHOLD:
        return "의미 유사 오류 비중이 높음 -> 의미 처리(어휘 접근) 단계에서의 어려움이 시사됨."
    return "발음 유사 오류와 의미 유사 오류의 비중이 비슷함 -> 특정 처리 단계로 치우친 패턴은 뚜렷하지 않음."
