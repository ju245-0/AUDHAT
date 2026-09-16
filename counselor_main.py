import sys

from PyQt5.QtWidgets import QApplication, QMessageBox

from activities.dictation.repository import list_session_summaries_for_user
from ui.counselor.main_window import CounselorMainWindow

DEFAULT_USER_ID = "local_user"


def main():
    app = QApplication(sys.argv)

    summaries = list_session_summaries_for_user(DEFAULT_USER_ID)
    if not summaries:
        QMessageBox.critical(None, "AUDHAT 상담가 모드", f"'{DEFAULT_USER_ID}' 사용자의 세션 데이터가 없습니다.")
        sys.exit(1)

    latest_session_id = summaries[-1].session_id  # list_session_summaries_for_user는 오름차순 정렬됨
    window = CounselorMainWindow(user_id=DEFAULT_USER_ID, session_id=latest_session_id)
    window.show()
    sys.exit(app.exec_())


if __name__ == "__main__":
    main()
