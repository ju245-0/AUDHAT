import json
from pathlib import Path

from activities.dictation.schema import Sentence

DEFAULT_QUESTION_BANK_PATH = Path(__file__).resolve().parents[2] / "data" / "question_bank.json"
EXTRA_QUESTION_BANK_DIR = Path(__file__).resolve().parents[2] / "data" / "question_bank.d"


def load_question_bank(path: Path = DEFAULT_QUESTION_BANK_PATH, extra_dir: Path | None = EXTRA_QUESTION_BANK_DIR) -> list[Sentence]:
    """문장 은행을 읽는다. 기본 파일(data/question_bank.json)에 더해 extra_dir(data/question_bank.d/)의 *.json도 같은 형식(문장 목록)으로
    합쳐서 읽는다. 문장을 추가할 때는 코드를 고치지 않고 파일만 넣으면 된다(sentence_id는 겹치면 안 된다)."""
    with open(path, encoding="utf-8") as f:
        raw = json.load(f)
    if extra_dir is not None and Path(extra_dir).is_dir():
        for extra_path in sorted(Path(extra_dir).glob("*.json")):
            with open(extra_path, encoding="utf-8") as f:
                raw = list(raw) + list(json.load(f))
    sentences = [Sentence.from_dict(item) for item in raw]
    ids = [s.sentence_id for s in sentences]
    duplicated = sorted({i for i in ids if ids.count(i) > 1})
    if duplicated:
        raise ValueError(f"sentence_id가 겹칩니다: {duplicated}")
    return sentences


def save_question_bank(sentences: list[Sentence], path: Path = DEFAULT_QUESTION_BANK_PATH) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump([s.to_dict() for s in sentences], f, ensure_ascii=False, indent=2)
