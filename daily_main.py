from core.runtime_env import prepare_environment

ENVIRONMENT = prepare_environment()  # PyQt5를 쓰기 전에: Qt 플랫폼 플러그인 경로, QWEN_API_KEY 찾기

import sys

from PyQt5.QtWidgets import QApplication, QMessageBox

from core.integration.test_mode import is_test_mode
from speech.edge_tts_engine import EdgeTTS
from speech.fallback_tts import FallbackTTS
from speech.pyttsx3_tts import Pyttsx3TTS
from speech.qwen_stt import QwenSTT
from speech.qwen_streaming_stt import QwenStreamingSTT
from ui.daily_flow.daily_flow_controller import DailyFlowController

KEY_HELP = ("QWEN_API_KEY를 찾지 못했습니다. 다음 중 하나로 지정하세요: (1) 프로젝트 폴더의 .env 파일에 한 줄 `QWEN_API_KEY=키`, "
            "(2) Windows 사용자 환경변수 QWEN_API_KEY(등록한 뒤에는 터미널을 새로 열지 않아도 앱이 레지스트리에서 읽습니다).")


def build_stt():
    """STT를 만든다. 실패하면 (None, 이유)."""
    try:
        return QwenStreamingSTT(QwenSTT()), None
    except RuntimeError as error:
        return None, KEY_HELP if "QWEN_API_KEY" in str(error) else str(error)
    except Exception as error:  # noqa: BLE001 - 라이브러리(openai 등) 문제도 이유를 보여 준다
        return None, f"STT를 준비하지 못했습니다: {type(error).__name__}: {error}"


def main():
    app = QApplication(sys.argv)

    test_mode = is_test_mode()
    stt, reason = build_stt()
    if stt is None:
        if not test_mode:
            QMessageBox.critical(None, "AUDHAT", reason)
            sys.exit(1)
        # 테스트 모드: STT 없이도 열어서 STT가 필요 없는 활동(목소리 반응하기, 청기백기, 기억하고 답변하기, 노래 속 단어 찾기)을 시험할 수 있게 한다.
        QMessageBox.warning(None, "AUDHAT 테스트 모드", "STT를 쓸 수 없어 받아 말하기는 건너뜁니다.\n\n" + reason)

    window = DailyFlowController(tts=FallbackTTS(EdgeTTS(voice="ko-KR-InJoonNeural"), Pyttsx3TTS), stt=stt, test_mode=test_mode)  # --test-mode 또는 AUDHAT_TEST_MODE=1
    window.show()
    sys.exit(app.exec_())


if __name__ == "__main__":
    main()
