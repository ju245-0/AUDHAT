"""활동 안내문(2-2): "시작하기"를 누른 뒤 화면에 글자로 보여 주면서 같은 문장을 음성으로 읽는다. 문구는 여기서 바꾼다."""
from __future__ import annotations

import json
from pathlib import Path

_CHEONGGI_TEXTS = Path(__file__).resolve().parents[2] / "activities" / "cheonggi_baekgi" / "texts.json"

DICTATION = ("지금부터 받아 말하기 활동을 시작합니다. 문장을 한 번 들려드립니다. "
             "문장이 끝나면 들은 내용을 최대한 정확하게 말해주세요. 말을 마치면 Enter를 눌러 주세요.")
RECALL_ANSWER = ("이야기를 듣고 이후 질문에 답하세요. 답은 단어로만 입력하세요. "
                 "질문이 끝나면 10초 안에 답을 입력하세요. 답이 여러 개이면 쉼표로 구분해 입력하세요.")
SONG_WORD = "노래를 듣다가 목표 단어가 들리면 Space를 눌러요. 끝난 뒤 몇 번 나왔는지 물어볼게요."
# 목소리 반응하기 안내문은 activities/voice_reaction/config.py의 GUIDE_TEXT 한 곳에서만 관리한다(화면 글자와 시스템 음성이 같은 문장).


def _cheonggi() -> str:
    try:
        texts = json.loads(_CHEONGGI_TEXTS.read_text(encoding="utf-8"))
        return " ".join(texts["intro_sentences"])  # 연습 안내 문구는 읽지도 보이지도 않는다
    except (OSError, ValueError, KeyError):
        return "문장 속 지시를 듣고 그대로 수행하세요. 지시와 지시 사이에는 스페이스바를 눌러 구분하세요. 대답을 마치면 Enter를 눌러 다음 문제로 넘어가세요."


def _voice_response() -> str:
    from activities.voice_reaction.config import GUIDE_TEXT

    return GUIDE_TEXT


def instruction_for(activity_id: str) -> str:
    return {
        "dictation": DICTATION, "recall_answer": RECALL_ANSWER, "song_word": SONG_WORD,
        "voice_response": _voice_response(), "cheonggi_baekgi": _cheonggi(),
    }.get(activity_id, "")
