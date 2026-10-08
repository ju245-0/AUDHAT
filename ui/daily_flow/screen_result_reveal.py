from PyQt5.QtCore import Qt, pyqtSignal
from PyQt5.QtWidgets import QLabel, QPushButton, QVBoxLayout, QWidget

from ui.design_tokens import COLOR_ACCENT_LISTEN, COLOR_BODY_TEXT, COLOR_ICON_BG_TEAL, COLOR_TITLE_TEXT, pill_button_style
from ui.icon_badge import IconBadge


class ResultRevealScreen(QWidget):
    """3-6. 결과 공개. 상담가용 세부 지표(오류유형/신뢰도 등)는 표시하지 않는다."""

    confirmed = pyqtSignal()

    def __init__(self, parent=None):
        super().__init__(parent)
        outer = QVBoxLayout(self)
        outer.setAlignment(Qt.AlignCenter)
        outer.setSpacing(16)

        outer.addWidget(IconBadge("check", COLOR_ICON_BG_TEAL, COLOR_ACCENT_LISTEN), alignment=Qt.AlignHCenter)

        self.summary_label = QLabel("")
        self.summary_label.setAlignment(Qt.AlignHCenter)
        font = self.summary_label.font()
        font.setPointSize(16)
        font.setBold(True)
        self.summary_label.setFont(font)
        self.summary_label.setStyleSheet(f"color: {COLOR_TITLE_TEXT}; background: transparent;")
        outer.addWidget(self.summary_label)

        self.score_label = QLabel("")
        self.score_label.setAlignment(Qt.AlignHCenter)
        self.score_label.setStyleSheet(f"color: {COLOR_BODY_TEXT}; background: transparent; font-size: 14px;")
        outer.addWidget(self.score_label)

        confirm_button = QPushButton("확인")
        confirm_button.setStyleSheet(pill_button_style(COLOR_ACCENT_LISTEN))
        confirm_button.setCursor(Qt.PointingHandCursor)
        confirm_button.clicked.connect(self.confirmed.emit)
        outer.addWidget(confirm_button, alignment=Qt.AlignHCenter)

    def set_cards(self, cards: list) -> None:
        """활동별 결과 카드(활동 이름, 표시 문구). 활동 간 종합 점수는 만들지 않는다."""
        self.summary_label.setText(f"{len(cards)}개의 활동을 완료했어요")
        self.score_label.setText("\n".join(f"{name}: {text}" for name, text in cards))

    def set_result(self, completed_activity_count: int, overall_score_percent: float) -> None:
        self.summary_label.setText(f"{completed_activity_count}개의 활동을 완료했어요")
        self.score_label.setText(f"오늘의 결과: {overall_score_percent:.0f}점")
