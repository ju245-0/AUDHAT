import sys

from PyQt5.QtWidgets import QApplication, QMessageBox

from core.integration.test_mode import is_test_mode
from speech.edge_tts_engine import EdgeTTS
from speech.qwen_stt import QwenSTT
from speech.qwen_streaming_stt import QwenStreamingSTT
from ui.daily_flow.daily_flow_controller import DailyFlowController


def main():
    app = QApplication(sys.argv)

    try:
        stt = QwenStreamingSTT(QwenSTT())
    except RuntimeError as error:
        QMessageBox.critical(None, "AUDHAT", str(error))
        sys.exit(1)

    window = DailyFlowController(tts=EdgeTTS(voice="ko-KR-InJoonNeural"), stt=stt, test_mode=is_test_mode())  # --test-mode 또는 AUDHAT_TEST_MODE=1
    window.show()
    sys.exit(app.exec_())


if __name__ == "__main__":
    main()
