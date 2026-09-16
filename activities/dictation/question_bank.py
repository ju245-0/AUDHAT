import json
from pathlib import Path

from activities.dictation.schema import Sentence

DEFAULT_QUESTION_BANK_PATH = Path(__file__).resolve().parents[2] / "data" / "question_bank.json"


def load_question_bank(path: Path = DEFAULT_QUESTION_BANK_PATH) -> list[Sentence]:
    with open(path, encoding="utf-8") as f:
        raw = json.load(f)
    return [Sentence.from_dict(item) for item in raw]


def save_question_bank(sentences: list[Sentence], path: Path = DEFAULT_QUESTION_BANK_PATH) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump([s.to_dict() for s in sentences], f, ensure_ascii=False, indent=2)
