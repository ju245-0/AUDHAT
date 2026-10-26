import json
from pathlib import Path

from activities.recall_answer.config import (
    QUESTIONS_PER_BLOCK,
    QUESTION_BANK_DIR,
    QUESTION_BANK_PATH,
)
from activities.recall_answer.schema import InformationUnit, Question, QuestionBank, Story

QUESTION_TYPES = {"basic", "attribute", "relation_order"}
ANSWER_CATEGORIES = {"person", "place", "object", "attribute", "time", "number", "person_place"}
STORY_FIELDS = {
    "story_id",
    "text",
    "info_units",
    "word_count",
    "sentence_count",
}
STORY_OPTIONAL_FIELDS = {"audio_id", "duration_ms", "difficulty_metadata"}
QUESTION_FIELDS = {
    "question_id",
    "story_id",
    "order_in_block",
    "question_type",
    "answer_category",
    "question_text",
    "units",
}
QUESTION_OPTIONAL_FIELDS = {"confusables", "input_error_candidates", "difficulty_metadata"}


def load_question_bank(path: Path = QUESTION_BANK_PATH, extra_dir: Path | None = QUESTION_BANK_DIR) -> QuestionBank:
    """문제은행을 읽는다. 기본 파일(question_bank.json)에 더해 extra_dir(data/recall_answer/question_bank.d/)의 *.json도
    같은 형식({"stories": [...], "questions": [...]})으로 합쳐서 읽는다. 파일을 넣기만 하면 코드 수정 없이 지문이 늘어난다."""
    with open(path, encoding="utf-8") as bank_file:
        raw = json.load(bank_file)
    if extra_dir is not None and Path(extra_dir).is_dir():
        for extra_path in sorted(Path(extra_dir).glob("*.json")):
            with open(extra_path, encoding="utf-8") as extra_file:
                extra = json.load(extra_file)
            _require(isinstance(extra, dict) and set(extra) == {"stories", "questions"},
                     f"{extra_path.name}: must contain only stories and questions")
            raw = {"stories": list(raw["stories"]) + list(extra["stories"]),
                   "questions": list(raw["questions"]) + list(extra["questions"])}
    return question_bank_from_dict(raw)


def question_bank_from_dict(raw: dict) -> QuestionBank:
    _require(isinstance(raw, dict), "bank root must be an object")
    _require(set(raw) == {"stories", "questions"}, "bank must contain only stories and questions")
    _require(isinstance(raw["stories"], list), "stories must be a list")
    _require(isinstance(raw["questions"], list), "questions must be a list")

    stories = [_story_from_dict(item) for item in raw["stories"]]
    questions = [_question_from_dict(item) for item in raw["questions"]]
    _validate_bank(stories, questions)
    return QuestionBank(stories, questions)


def _story_from_dict(data: dict) -> Story:
    _require(isinstance(data, dict), "each story must be an object")
    _require(STORY_FIELDS <= set(data), "story is missing required metadata")
    _require(set(data) <= STORY_FIELDS | STORY_OPTIONAL_FIELDS, "story has unknown fields")
    raw_units = data["info_units"]
    _require(isinstance(raw_units, list), "story info_units must be a list")
    info_units = []
    for unit in raw_units:
        if isinstance(unit, str):
            info_units.append(InformationUnit([unit]))
        else:
            _require(isinstance(unit, dict) and set(unit) == {"forms"}, "information unit must be text or a forms object")
            info_units.append(InformationUnit(unit["forms"]))
    story = Story.from_dict({**data, "info_units": [unit.to_dict() for unit in info_units]})
    _require(bool(story.story_id.strip()), "story_id must not be empty")
    _require(bool(story.text.strip()), f"story {story.story_id}: text must not be empty")
    _require(bool(story.info_units) and all(unit.forms and all(form.strip() for form in unit.forms) for unit in story.info_units), f"story {story.story_id}: info_units must not be empty")
    _require(story.duration_ms is None or story.duration_ms > 0, f"story {story.story_id}: duration_ms must be positive when available")
    _require(story.word_count > 0 and story.sentence_count > 0, f"story {story.story_id}: counts must be positive")
    return story


def _question_from_dict(data: dict) -> Question:
    _require(isinstance(data, dict), "each question must be an object")
    _require(QUESTION_FIELDS <= set(data), "question is missing required answer metadata")
    _require(set(data) <= QUESTION_FIELDS | QUESTION_OPTIONAL_FIELDS, "question has unknown fields")
    _require(isinstance(data["units"], list), "question units must be a list")
    for unit in data["units"]:
        _require(isinstance(unit, dict), "each answer unit must be an object")
        _require(set(unit) <= {"unit_id", "canonical", "accepted", "pending_accepted"}, "answer unit has unknown fields")
        _require({"unit_id", "canonical", "accepted"} <= set(unit), "answer unit is missing required fields")
    question = Question.from_dict(data)
    _require(bool(question.question_id.strip()), "question_id must not be empty")
    _require(bool(question.question_text.strip()), f"question {question.question_id}: question_text must not be empty")
    _require(question.question_type in QUESTION_TYPES, f"question {question.question_id}: invalid question_type")
    _require(question.answer_category in ANSWER_CATEGORIES, f"question {question.question_id}: invalid answer_category")
    _require(question.order_in_block in range(1, QUESTIONS_PER_BLOCK + 1), f"question {question.question_id}: order_in_block must be 1 or 2")
    _require(bool(question.units), f"question {question.question_id}: units must not be empty")
    _require(bool(question.units), f"question {question.question_id}: units must not be empty")
    unit_ids = [unit.unit_id for unit in question.units]
    _require(len(set(unit_ids)) == len(unit_ids), f"question {question.question_id}: unit_id values must be unique")
    _require(all(unit.unit_id.strip() and unit.canonical.strip() for unit in question.units), f"question {question.question_id}: unit_id and canonical answer must not be empty")
    _require(all(unit.accepted and all(answer.strip() for answer in unit.accepted) for unit in question.units), f"question {question.question_id}: every unit needs accepted answers")
    _require(all(answer.strip() for answer in question.confusables + question.input_error_candidates), f"question {question.question_id}: candidate answers must not be empty")
    return question


def _validate_bank(stories: list[Story], questions: list[Question]) -> None:
    _require(len(stories) >= 1, "bank must contain at least one story")
    story_ids = [story.story_id for story in stories]
    question_ids = [question.question_id for question in questions]
    _require(len(set(story_ids)) == len(story_ids), "story_id values must be unique")
    _require(len(set(question_ids)) == len(question_ids), "question_id values must be unique")

    for question in questions:
        _require(question.story_id in set(story_ids), f"question {question.question_id}: unknown story_id")

    for story_id in story_ids:
        story_questions = [question for question in questions if question.story_id == story_id]
        _require(len(story_questions) == QUESTIONS_PER_BLOCK, f"story {story_id}: expected two questions")
        _require(sorted(question.order_in_block for question in story_questions) == [1, 2], f"story {story_id}: question order must be 1 and 2")


def _require(condition: bool, message: str) -> None:
    if not condition:
        raise ValueError(message)