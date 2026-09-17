from PyQt5.QtCore import Qt, pyqtSignal
from PyQt5.QtWidgets import QLabel, QLineEdit, QPushButton, QVBoxLayout, QWidget

from core.daily.accounts_repository import account_exists, create_account, verify_login
from ui.design_tokens import COLOR_ACCENT_LISTEN, COLOR_ACCENT_SPEAK, COLOR_CAPTION_TEXT, COLOR_TITLE_TEXT, pill_button_style


class LoginScreen(QWidget):
    """3-1. 로그인. 계정이 없으면 그 자리에서 새로 만든다(별도 회원가입 화면 없이)."""

    login_succeeded = pyqtSignal(str)  # user_id

    def __init__(self, parent=None):
        super().__init__(parent)

        outer = QVBoxLayout(self)
        outer.setAlignment(Qt.AlignCenter)
        outer.setSpacing(16)

        title = QLabel("AUDHAT")
        title.setAlignment(Qt.AlignHCenter)
        font = title.font()
        font.setPointSize(20)
        font.setBold(True)
        title.setFont(font)
        title.setStyleSheet(f"color: {COLOR_TITLE_TEXT}; background: transparent;")
        outer.addWidget(title)

        self.id_input = QLineEdit()
        self.id_input.setPlaceholderText("아이디")
        self.id_input.setFixedWidth(260)
        self.id_input.setAlignment(Qt.AlignCenter)
        outer.addWidget(self.id_input, alignment=Qt.AlignHCenter)

        self.password_input = QLineEdit()
        self.password_input.setPlaceholderText("비밀번호")
        self.password_input.setEchoMode(QLineEdit.Password)
        self.password_input.setFixedWidth(260)
        self.password_input.setAlignment(Qt.AlignCenter)
        self.password_input.returnPressed.connect(self._on_login_clicked)
        outer.addWidget(self.password_input, alignment=Qt.AlignHCenter)

        self.login_button = QPushButton("로그인")
        self.login_button.setStyleSheet(pill_button_style(COLOR_ACCENT_LISTEN))
        self.login_button.setCursor(Qt.PointingHandCursor)
        self.login_button.clicked.connect(self._on_login_clicked)
        outer.addWidget(self.login_button, alignment=Qt.AlignHCenter)

        self.error_label = QLabel("")
        self.error_label.setAlignment(Qt.AlignHCenter)
        self.error_label.setStyleSheet(f"color: {COLOR_ACCENT_SPEAK}; background: transparent; font-size: 11px;")
        outer.addWidget(self.error_label)

        self.hint_label = QLabel("계정이 없으면 입력한 아이디/비밀번호로 새로 만들어져요")
        self.hint_label.setAlignment(Qt.AlignHCenter)
        self.hint_label.setStyleSheet(f"color: {COLOR_CAPTION_TEXT}; background: transparent; font-size: 10px;")
        outer.addWidget(self.hint_label)

    def _on_login_clicked(self) -> None:
        user_id = self.id_input.text().strip()
        password = self.password_input.text()

        if not user_id or not password:
            self._show_error("아이디와 비밀번호를 입력해주세요.")
            return

        if not account_exists(user_id):
            create_account(user_id, password)
            self.login_succeeded.emit(user_id)
            return

        if verify_login(user_id, password):
            self.error_label.setText("")
            self.login_succeeded.emit(user_id)
        else:
            self._show_error("아이디 또는 비밀번호가 올바르지 않습니다.")

    def _show_error(self, message: str) -> None:
        self.error_label.setText(message)
        self.password_input.clear()
