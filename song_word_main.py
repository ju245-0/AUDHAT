"""노래 속 단어 찾기 단독 실행: python song_word_main.py [--pack dev_rabbit_play] [--user local_user]

개발용 음원 팩(verified: false)이면 기록은 테스트 세션으로 저장된다(일반 상담가 화면·주간 집계에서 제외).
기록 위치는 다른 활동과 같다: data/<user>/<날짜>/song_word/ (scoring.json 포함).
"""
from core.runtime_env import prepare_environment

prepare_environment()  # PyQt5를 쓰기 전에: Qt 플랫폼 플러그인 경로, QWEN_API_KEY 찾기

import sys

from PyQt5.QtWidgets import QApplication

from core.integration.adapters.song_word import SongWordRunner
from core.integration.plans import make_plan
from core.integration.services import build_services
from core.integration.test_mode import test_store, is_test_mode


def _arg(name: str, default: str) -> str:
    return sys.argv[sys.argv.index(name) + 1] if name in sys.argv and sys.argv.index(name) + 1 < len(sys.argv) else default


def main():
    app = QApplication(sys.argv)
    user = _arg("--user", "local_user")
    plan = make_plan("song_word", "SINGLE_RUN", user, 1)
    store = test_store() if is_test_mode() else None  # --test-mode이면 별도 저장소
    runner = SongWordRunner(plan, build_services(), store=store, pack_id=_arg("--pack", "") or None)
    runner.finished.connect(lambda result: print(f"완료: 점수(참고용 초안) {result.allocation_score}"))
    runner.aborted.connect(lambda reason: print(f"중단: {reason}"))
    runner.start()
    runner.widget().show()
    code = app.exec_()
    runner.stop()
    sys.exit(code)


if __name__ == "__main__":
    main()
