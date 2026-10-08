import sys

from PyQt5.QtWidgets import QApplication, QMessageBox

from core.integration.bootstrap import build_report_service
from ui.counselor.main_window import CounselorMainWindow

DEFAULT_USER_ID = "local_user"


def main():
    app = QApplication(sys.argv)

    service = build_report_service()
    latest = None  # (started_at, activity_id, session_id)
    for tab in service.tabs(DEFAULT_USER_ID):
        if not tab.enabled:
            continue
        for choice in service.sessions(DEFAULT_USER_ID, tab.activity_id):
            candidate = (choice.started_at, tab.activity_id, choice.session_id)
            if latest is None or candidate > latest:
                latest = candidate
    if latest is None:
        QMessageBox.critical(None, "AUDHAT 상담가 모드", f"'{DEFAULT_USER_ID}' 사용자의 세션 데이터가 없습니다.")
        sys.exit(1)

    window = CounselorMainWindow(user_id=DEFAULT_USER_ID, session_id=latest[2], service=service, activity_id=latest[1])
    window.show()
    sys.exit(app.exec_())


if __name__ == "__main__":
    main()
