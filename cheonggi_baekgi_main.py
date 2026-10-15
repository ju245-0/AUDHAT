from core.runtime_env import prepare_environment

prepare_environment()  # PyQt5를 쓰기 전에: Qt 플랫폼 플러그인 경로, QWEN_API_KEY 찾기

import sys

from PyQt5.QtWidgets import QApplication

from activities.cheonggi_baekgi import config
from speech.fallback_tts import make_default_tts
from ui.cheonggi_baekgi.cheonggi_baekgi_window import CheonggiBaekgiWindow


def main() -> None:
    app = QApplication(sys.argv)
    window = CheonggiBaekgiWindow(tts=make_default_tts(voice=config.TTS_VOICE, rate=config.TTS_RATE))
    window.show()
    print(f"[cheonggi-baekgi] session={window.session_id} seed={window.seed}")
    sys.exit(app.exec_())


if __name__ == "__main__":
    main()
