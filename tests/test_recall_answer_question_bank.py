import pytest

from activities.recall_answer.config import (
    ANSWER_WINDOW_S,
    AUTO_CUT,
    BANK_STORY_COUNT,
    BLOCKS_PER_SESSION,
    DONT_KNOW_ANSWERS,
    INPUT_ERROR_MAX_DIST,
    LATE_WINDOW_ENABLED,
    QUESTIONS_PER_BLOCK,
    SPELLING_SIMILAR_MAX_DIST,
    SPELLING_SIMILAR_MAX_RATIO,
)
from activities.recall_answer.question_bank import load_question_bank, question_bank_from_dict
from activities.recall_answer.schema import TrialRecord


def _bank_data():
    stories = [
        {
            "story_id": f"story_{block}",
            "text": f"story text {block}",
            "info_units": [{"forms": [f"fact {block}"]}],
            "audio_id": None,
            "duration_ms": 5000,
            "word_count": 5,
            "sentence_count": 2,
            "difficulty_metadata": {"level": block},
        }
        for block in range(BANK_STORY_COUNT)
    ]
    questions = [
        {
            "question_id": f"question_{block}_{order}",
            "story_id": f"story_{block}",
            "order_in_block": order,
            "question_type": "basic",
            "answer_category": "person",
            "question_text": "누구인가요?",
            "units": [{
                "unit_id": "u1",
                "canonical": f"person_{block}",
                "accepted": [f"person_{block}", f"name_{block}"],
                "pending_accepted": [],
            }],
            "confusables": [],
            "difficulty_metadata": {},
        }
        for block in range(BANK_STORY_COUNT)
        for order in range(1, QUESTIONS_PER_BLOCK + 1)
    ]
    return {"stories": stories, "questions": questions}


def test_question_bank_loads_five_stories_and_two_questions_per_story():
    bank = question_bank_from_dict(_bank_data())

    assert len(bank.stories) == BANK_STORY_COUNT
    assert len(bank.questions) == BANK_STORY_COUNT * QUESTIONS_PER_BLOCK
    assert [question.order_in_block for question in bank.questions[:2]] == [1, 2]


def test_question_bank_rejects_wrong_question_count():
    raw = _bank_data()
    raw["questions"].pop()

    with pytest.raises(ValueError, match="exactly 10 questions"):
        question_bank_from_dict(raw)


def test_question_bank_rejects_unknown_story_reference():
    raw = _bank_data()
    raw["questions"][0]["story_id"] = "missing_story"

    with pytest.raises(ValueError, match="unknown story_id"):
        question_bank_from_dict(raw)


def test_question_bank_rejects_unknown_question_type():
    raw = _bank_data()
    raw["questions"][0]["question_type"] = "causal"

    with pytest.raises(ValueError, match="invalid question_type"):
        question_bank_from_dict(raw)


def test_question_bank_rejects_answer_unit_without_canonical_answer():
    raw = _bank_data()
    del raw["questions"][0]["units"][0]["canonical"]

    with pytest.raises(ValueError, match="answer unit is missing required fields"):
        question_bank_from_dict(raw)


def test_story_variants_stay_separate_from_question_answer_units():
    bank = load_question_bank()

    quantity_variants = bank.stories[0].info_units[7]
    apple_answer = bank.questions[0].units[0]
    assert quantity_variants.forms == ["세개", "3개", "세", "3"]
    assert apple_answer.unit_id == "u1"
    assert apple_answer.canonical == "사과"
    assert apple_answer.accepted == ["사과"]
    assert apple_answer.pending_accepted == []


def test_question_candidate_fields_and_pending_answers_are_empty_safe():
    raw = _bank_data()
    for question in raw["questions"]:
        question.pop("confusables")
        question["units"][0].pop("pending_accepted")

    bank = question_bank_from_dict(raw)

    assert all(question.confusables == [] for question in bank.questions)
    assert all(question.input_error_candidates == [] for question in bank.questions)
    assert all(question.units[0].pending_accepted == [] for question in bank.questions)


def test_question_bank_loads_user_provided_content_file():
    bank = load_question_bank()

    assert [story.story_id for story in bank.stories] == ["S01", "S02", "S03", "S04", "S05"]
    assert len(bank.questions) == 10
    assert bank.stories[0].info_units[7].forms == ["세개", "3개", "세", "3"]
    assert bank.questions[4].units[1].canonical == "공원"
    assert bank.questions[7].units[0].pending_accepted == ["녹색"]
    assert all(story.word_count == len(story.text.split()) for story in bank.stories)
    assert all(story.sentence_count == story.text.count(".") for story in bank.stories)


def test_trial_record_round_trips_raw_response_and_timing_fields():
    record = TrialRecord(
        userid="user",
        sessionid="session",
        dayindex=1,
        activityid="recall_answer",
        blockindex=1,
        trialindex=1,
        order_in_block=1,
        story_id="story_0",
        question_id="question_0_1",
        question_type="basic",
        answer_category="person",
        response_text_raw="원문 그대로",
        response_units=["원문 그대로"],
        matched_units=[],
        wrong_unit_types=[],
        extra_units=[],
        status="incorrect",
        error_type="not_mentioned",
        score=0,
        needs_review=False,
        t0_ms=1000,
        first_key_ms=1200,
        submit_ms=2500,
        first_key_latency_ms=200,
        submit_latency_ms=1500,
        typing_duration_ms=1300,
    )

    restored = TrialRecord.from_dict(record.to_dict())
    assert restored.response_text_raw == "원문 그대로"
    assert restored.t0_ms == 1000
    assert restored.first_key_latency_ms == 200
    assert restored.submit_latency_ms == 1500
    assert restored.typing_duration_ms == 1300


def test_prototype_configuration_matches_specification():
    assert (BLOCKS_PER_SESSION, QUESTIONS_PER_BLOCK, BANK_STORY_COUNT) == (2, 2, 5)
    assert ANSWER_WINDOW_S == 10
    assert AUTO_CUT is True
    assert LATE_WINDOW_ENABLED is False
    assert (SPELLING_SIMILAR_MAX_DIST, SPELLING_SIMILAR_MAX_RATIO, INPUT_ERROR_MAX_DIST) == (2, 0.34, 1)
    assert DONT_KNOW_ANSWERS == {
        "모름",
        "모르겠어요",
        "모르겠습니다",
        "기억안나요",
        "기억이안나요",
        "기억나지않아요",
        "생각안나요",
        "잘모르겠어요",
    }