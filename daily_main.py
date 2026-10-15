import sys

from PyQt5.QtWidgets import QApplication, QMessageBox

from core.integration.test_mode import is_test_mode
from speech.edge_tts_engine import EdgeTTS
from speech.qwen_stt import QwenSTT
from speech.qwen_streaming_stt import QwenStreamingSTT
from ui.daily_flow.daily_flow_controller import DailyFlowController


def main():
    app = QApplication(sys.argv)

    test_mode = is_test_mode()
    try:
        stt = QwenStreamingSTT(QwenSTT())
    except RuntimeError as error:
        if not test_mode:
            QMessageBox.critical(None, "AUDHAT", str(error))
            sys.exit(1)
        # 테스트 모드: STT 없이도 열어서 STT가 필요 없는 활동(목소리 반응하기, 청기백기, 기억하고 답변하기, 노래 속 단어 찾기)을 시험할 수 있게 한다.
        QMessageBox.warning(None, "AUDHAT 테스트 모드", f"STT를 쓸 수 없어 받아 말하기는 건너뜁니다.
{error}")
        stt = None

    window = DailyFlowController(tts=EdgeTTS(voice="ko-KR-InJoonNeural"), stt=stt, test_mode=test_mode)  # --test-mode 또는 AUDHAT_TEST_MODE=1
    window.show()
    sys.exit(app.exec_())


if __name__ == "__main__":
    main()
