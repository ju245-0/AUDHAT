from core.runtime_env import prepare_environment

prepare_environment()  # PyQt5를 쓰기 전에: Qt 플랫폼 플러그인 경로, QWEN_API_KEY 찾기

import sys

from PyQt5.QtWidgets import QApplication, QMessageBox

from core.integration.bootstrap import build_report_service
from core.integration.test_mode import build_test_registry, daily_dir, is_test_mode, test_store
from ui.counselor.main_window import CounselorMainWindow

DEFAULT_USER_ID = "local_user"


def main():
    app = QApplication(sys.argv)

    test_mode = is_test_mode()  # --test-mode 또는 AUDHAT_TEST_MODE=1이면 테스트 저장소의 기록(라벨 포함)을 본다
    if test_mode:
        store = test_store()
        service = build_report_service(build_test_registry(store), store, include_test=True)
    else:
        service = build_report_service()
    latest = None  # (started_at, activity_id, session_id)
    for tab in service.tabs(DEFAULT_USER_ID):
        if not tab.has_data:
            continue
        for choice in service.sessions(DEFAULT_USER_ID, tab.activity_id):
            candidate = (choice.started_at, tab.activity_id, choice.session_id)
            if latest is None or candidate > latest:
                latest = candidate
    # 기록이 하나도 없어도 창은 열린다(탭마다 "기록 없음"이 보인다)
    window = CounselorMainWindow(user_id=DEFAULT_USER_ID, session_id=latest[2] if latest else None, service=service,
                                 activity_id=latest[1] if latest else None,
                                 test_mode=test_mode, daily_dir=daily_dir() if test_mode else None)
    window.show()
    sys.exit(app.exec_())


if __name__ == "__main__":
    main()
