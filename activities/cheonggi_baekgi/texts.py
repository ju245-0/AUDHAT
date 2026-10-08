import json
from pathlib import Path

TEXTS_PATH = Path(__file__).with_name("texts.json")


def load_texts(path: Path = TEXTS_PATH) -> dict:
    texts = json.loads(path.read_text(encoding="utf-8"))
    required = {"intro_sentences", "practice_notice", "main_notice", "practice_input_label",
                "practice_target_label", "waiting_focus", "complete_voice", "start_title", "start_button", "result_title"}
    missing = required - set(texts)
    if missing:
        raise ValueError(f"texts.json is missing keys: {sorted(missing)}")
    if len(texts["intro_sentences"]) != 3:
        raise ValueError("intro_sentences must contain exactly 3 sentences")
    return texts
