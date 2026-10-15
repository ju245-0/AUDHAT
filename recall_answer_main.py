"""기억하고 답변하기 단독 실행 (수동 점검용, Edge TTS - 인터넷 필요).

실행: python recall_answer_main.py
"""
from core.runtime_env import prepare_environment

prepare_environment()  # PyQt5를 쓰기 전에: Qt 플랫폼 플러그인 경로, QWEN_API_KEY 찾기

import sys
import uuid
from datetime import datetime

from PyQt5.QtWidgets import QApplication

from speech.fallback_tts import make_default_tts
from ui.recall_answer.recall_answer_window import RecallAnswerWindow


MALE_VOICE = "ko-KR-InJoonNeural"  # 남성 목소리


def main() -> None:
    app = QApplication(sys.argv)
    session_id = f"RECALL_{datetime.now().strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}"
    window = RecallAnswerWindow(user_id="local_user", session_id=session_id, dayindex=1, tts=make_default_tts(voice=MALE_VOICE))
    window.resize(560, 640)
    window.show()
    print(f"[recall-answer] session={session_id}")
    sys.exit(app.exec_())


if __name__ == "__main__":
    main()
