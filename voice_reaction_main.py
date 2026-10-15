from core.runtime_env import prepare_environment

prepare_environment()  # PyQt5를 쓰기 전에: Qt 플랫폼 플러그인 경로, QWEN_API_KEY 찾기

import sys

from PyQt5.QtWidgets import QApplication

from speech.fallback_tts import make_default_tts
from ui.voice_reaction.voice_reaction_window import VoiceReactionWindow


def main():
    app = QApplication(sys.argv)
    window = VoiceReactionWindow(tts=make_default_tts())
    window.show()
    sys.exit(app.exec_())


if __name__ == "__main__":
    main()
