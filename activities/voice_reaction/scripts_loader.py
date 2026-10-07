import json
from pathlib import Path

from activities.voice_reaction.config import SCRIPTS_PATH
from activities.voice_reaction.schema import ScriptUtterance

_REPO_ROOT = Path(__file__).resolve().parents[2]


def load_scripts(path: str = SCRIPTS_PATH) -> dict[str, list[ScriptUtterance]]:
    with open(_REPO_ROOT / path, encoding="utf-8") as f:
        raw = json.load(f)

    scripts: dict[str, list[ScriptUtterance]] = {}
    for script_id, lines in raw.items():
        utterances = []
        prev_speaker = None
        for i, (speaker, text) in enumerate(lines):
            is_first = prev_speaker is None
            is_transition = (not is_first) and speaker != prev_speaker
            utterances.append(
                ScriptUtterance(
                    index=i,
                    speaker=speaker,
                    text=text,
                    prev_speaker=prev_speaker,
                    is_first=is_first,
                    is_transition=is_transition,
                )
            )
            prev_speaker = speaker
        scripts[script_id] = utterances
    return scripts
