from activities.dictation.error_classification import classify_trial_errors
from activities.dictation.notes import generate_info_processing_note
from activities.dictation.phonetic import is_phonetically_similar, levenshtein_distance
from activities.dictation.pos_tagging import estimate_pos_role
from activities.dictation.scoring import (
    TrialAttentionPoint,
    compute_memory_score,
    compute_sentence_meaning_score,
    compute_sustained_attention_score,
)
from activities.dictation.schema import Sentence, Word


def _spec_example_sentence() -> Sentence:
    """스펙 3번의 예시 문장: 노란 모자를 쓴 아이가 뛰어간다."""
    return Sentence(
        sentence_id="S001",
        text="노란 모자를 쓴 아이가 뛰어간다.",
        difficulty=2,
        words=[
            Word("w1", "노란", "modifier"),
            Word("w2", "모자를", "head"),
            Word("w3", "쓴", "modifier"),
            Word("w4", "아이가", "head"),
            Word("w5", "뛰어간다", "head"),
        ],
    )


def test_pos_tagging_matches_spec_example():
    assert estimate_pos_role("노란") == "modifier"
    assert estimate_pos_role("모자를") == "head"
    assert estimate_pos_role("쓴") == "modifier"
    assert estimate_pos_role("아이가") == "head"
    assert estimate_pos_role("뛰어간다") == "head"


def test_levenshtein_distance_basic():
    assert levenshtein_distance("가나다", "가나다") == 0
    assert levenshtein_distance("", "가나") == 2
    assert levenshtein_distance("가나다", "가나") == 1


def test_phonetic_similarity_close_words():
    assert is_phonetically_similar("아이가", "아이") is True  # 조사 하나 차이


def test_phonetic_similarity_unrelated_words():
    assert is_phonetically_similar("아이가", "자동차") is False


def test_classify_trial_errors_matches_spec_example():
    sentence = _spec_example_sentence()
    # STT 결과: "모자를 쓴 아이 뛰어간다" (스펙 8번 예시)
    errors = classify_trial_errors(sentence, "모자를 쓴 아이 뛰어간다")

    by_word_id = {e.word_id: e for e in errors}

    omission = by_word_id["w1"]
    assert omission.error_type == "omission"
    assert omission.pos_role == "modifier"
    assert omission.relative_position_ratio is None

    substitution = by_word_id["w4"]
    assert substitution.error_type == "substitution"
    assert substitution.response_form == "아이"
    assert substitution.sub_type == "phonetic_similar"
    assert substitution.relative_position_ratio == 3 / 5  # 스펙 예시의 0.6과 일치

    # 정반응(모자를/쓴/뛰어간다)은 word_level_errors 에 포함되지 않는다.
    assert "w2" not in by_word_id
    assert "w3" not in by_word_id
    assert "w5" not in by_word_id


def test_classify_trial_errors_insertion():
    sentence = _spec_example_sentence()
    errors = classify_trial_errors(sentence, "노란 모자를 쓴 진짜 아이가 뛰어간다")
    insertions = [e for e in errors if e.error_type == "insertion"]
    assert len(insertions) == 1
    assert insertions[0].response_form == "진짜"


def test_sentence_meaning_score_all_correct():
    sentence = _spec_example_sentence()
    errors = classify_trial_errors(sentence, sentence.text.rstrip("."))
    score = compute_sentence_meaning_score(len(sentence.words), errors)
    assert score == 1.0


def test_sentence_meaning_score_with_phonetic_substitution():
    sentence = _spec_example_sentence()
    errors = classify_trial_errors(sentence, "모자를 쓴 아이 뛰어간다")  # w1 누락 + w4 발음유사 변형
    score = compute_sentence_meaning_score(len(sentence.words), errors)
    # correct=3(모자를,쓴,뛰어간다) + phonetic=1*0.5 = 3.5, / 5 = 0.7
    assert score == 0.7


def test_info_processing_note_thresholds():
    assert "음운 처리" in generate_info_processing_note(phonetic_similar_count=8, semantic_similar_count=2)
    assert "의미 처리" in generate_info_processing_note(phonetic_similar_count=1, semantic_similar_count=9)


def test_memory_score_penalizes_late_errors():
    early_errors_score = compute_memory_score([0.8, 0.8], error_position_ratios=[0.1, 0.1])
    late_errors_score = compute_memory_score([0.8, 0.8], error_position_ratios=[0.9, 0.9])
    assert late_errors_score < early_errors_score


def test_sustained_attention_score_penalizes_increasing_error_trend():
    stable = compute_sustained_attention_score(
        [
            TrialAttentionPoint(session_elapsed_time_sec=t, error_rate=0.2, trial_duration_sec=5.0)
            for t in (0, 10, 20, 30)
        ]
    )
    worsening = compute_sustained_attention_score(
        [
            TrialAttentionPoint(session_elapsed_time_sec=t, error_rate=rate, trial_duration_sec=5.0)
            for t, rate in zip((0, 10, 20, 30), (0.0, 0.2, 0.5, 0.9))
        ]
    )
    assert worsening < stable
