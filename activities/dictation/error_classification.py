from typing import Optional

from activities.dictation.alignment import align_words
from activities.dictation.phonetic import is_phonetically_similar
from activities.dictation.pos_tagging import estimate_pos_role
from activities.dictation.schema import Sentence, SubstitutionSubType, WordLevelError
from activities.dictation.semantic import NullSemanticSimilarityJudge, SemanticSimilarityJudge


def tokenize_response(stt_text: str) -> list[str]:
    """STT 결과 문자열을 어절(공백) 단위로 분리한다. 문제 은행 단어 단위와 동일한 기준."""
    return stt_text.split()


def classify_substitution(
    original_word: str,
    response_word: str,
    semantic_judge: SemanticSimilarityJudge,
) -> tuple[SubstitutionSubType, Optional[bool]]:
    """변형 오류 하위 분류 (스펙 4-3). a) 발음 유사 -> b) 의미 유사(수동) -> c) 무관 순서로 판정."""
    if is_phonetically_similar(original_word, response_word):
        return "phonetic_similar", None

    is_semantic = semantic_judge.judge(original_word, response_word)
    if is_semantic is True:
        return "semantic_similar", True
    if is_semantic is False:
        return "unrelated", False
    return "unrelated", None  # 판정 대기: 상담가가 체크하면 is_semantic_similar 만 갱신된다.


def classify_trial_errors(
    sentence: Sentence,
    stt_text: str,
    semantic_judge: Optional[SemanticSimilarityJudge] = None,
) -> list[WordLevelError]:
    """원문 문장과 STT 결과를 비교해 word_level_errors 목록을 만든다 (정반응은 제외).

    5-3(문장 내 상대적 오류 위치)은 STT에 단어별 타임스탬프가 없으므로, 단어 순서
    인덱스를 문장 전체 단어 수로 나눈 비율로 근사한다. 원문에 존재하는 단어(omission,
    substitution)는 원문 내 위치로, 원문에 없는 단어(insertion)는 응답 내 위치로 계산한다.
    omission은 응답에 아예 등장하지 않으므로 위치를 추정할 수 없어 null로 남긴다.
    """
    semantic_judge = semantic_judge or NullSemanticSimilarityJudge()

    original_words = [w.surface_form for w in sentence.words]
    response_words = tokenize_response(stt_text)
    total_original = len(original_words)
    total_response = len(response_words)

    ops = align_words(original_words, response_words)
    errors: list[WordLevelError] = []

    for op in ops:
        if op.op_type == "equal":
            continue

        if op.op_type == "omission":
            word = sentence.words[op.orig_index]
            errors.append(
                WordLevelError(
                    word_id=word.word_id,
                    surface_form=word.surface_form,
                    pos_role=word.pos_role,
                    error_type="omission",
                    relative_position_ratio=None,
                )
            )

        elif op.op_type == "insertion":
            response_word = response_words[op.resp_index]
            ratio = (op.resp_index / total_response) if total_response else None
            errors.append(
                WordLevelError(
                    word_id=None,
                    surface_form=None,
                    pos_role=estimate_pos_role(response_word),
                    error_type="insertion",
                    response_form=response_word,
                    relative_position_ratio=ratio,
                )
            )

        elif op.op_type == "substitution":
            word = sentence.words[op.orig_index]
            response_word = response_words[op.resp_index]
            sub_type, is_semantic = classify_substitution(word.surface_form, response_word, semantic_judge)
            ratio = (op.orig_index / total_original) if total_original else None
            errors.append(
                WordLevelError(
                    word_id=word.word_id,
                    surface_form=word.surface_form,
                    pos_role=word.pos_role,
                    error_type="substitution",
                    response_form=response_word,
                    sub_type=sub_type,
                    is_semantic_similar=is_semantic,
                    relative_position_ratio=ratio,
                )
            )

    return errors
