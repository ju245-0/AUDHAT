from core.runtime_env import prepare_environment

prepare_environment()  # PyQt5를 쓰기 전에: Qt 플랫폼 플러그인 경로, QWEN_API_KEY 찾기

import sys

from PyQt5.QtWidgets import QApplication, QMessageBox

from speech.fallback_tts import make_default_tts
from speech.qwen_stt import QwenSTT
from speech.qwen_streaming_stt import QwenStreamingSTT
from ui.dictation_user_window import DictationUserWindow


def main():
    app = QApplication(sys.argv)

    try:
        stt = QwenStreamingSTT(QwenSTT())
    except RuntimeError as error:
        QMessageBox.critical(None, "AUDHAT", str(error))
        sys.exit(1)

    window = DictationUserWindow(tts=make_default_tts(voice="ko-KR-InJoonNeural"), stt=stt)
    window.show()
    sys.exit(app.exec_())


if __name__ == "__main__":
    main()
