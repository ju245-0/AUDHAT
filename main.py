import sys

from PyQt5.QtWidgets import QApplication, QMessageBox

from speech.edge_tts_engine import EdgeTTS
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

    window = DictationUserWindow(tts=EdgeTTS(voice="ko-KR-InJoonNeural"), stt=stt)
    window.show()
    sys.exit(app.exec_())


if __name__ == "__main__":
    main()
