from PyQt5.QtCore import Qt, pyqtSignal
from PyQt5.QtWidgets import QHBoxLayout, QLabel, QPushButton, QVBoxLayout, QWidget

from ui.design_tokens import COLOR_ACCENT_LISTEN, COLOR_ICON_BG_TEAL, COLOR_TITLE_TEXT, pill_button_style
from ui.icon_badge import IconBadge
from ui.typography import size_px


class ProblemScreen(QWidget):
    """F/J 정적 키 카드 + 중립 확인점 + (재생 중에만) 음성재생 아이콘.
    cue 단계에서만 '한 번 더 듣기'/'바로 시작' 버튼이 보인다. 문항 텍스트/진행률/점수 없음."""

    listen_again_clicked = pyqtSignal()
    start_now_clicked = pyqtSignal()

    def __init__(self, parent=None):
        super().__init__(parent)
        outer = QVBoxLayout(self)
        outer.setAlignment(Qt.AlignCenter)
        outer.setSpacing(24)

        self.icon_slot = QVBoxLayout()
        self.icon_slot.setAlignment(Qt.AlignHCenter)
        self.voice_icon = IconBadge("speaker", COLOR_ICON_BG_TEAL, COLOR_ACCENT_LISTEN, diameter=80)
        self.voice_icon.hide()
        self.icon_slot.addWidget(self.voice_icon)
        outer.addLayout(self.icon_slot)

        cards_row = QHBoxLayout()
        cards_row.setSpacing(40)
        self.f_card = self._key_card("F")
        self.j_card = self._key_card("J")
        cards_row.addWidget(self.f_card)
        cards_row.addWidget(self.j_card)
        for card in (self.f_card, self.j_card):  # 숨겨도 자리는 그대로 두어 화면이 흔들리지 않게 한다
            policy = card.sizePolicy()
            policy.setRetainSizeWhenHidden(True)
            card.setSizePolicy(policy)
            card.hide()  # F/J 표시는 제시문(대화)이 나오는 동안만 보인다
        outer.addLayout(cards_row)

        # 키 입력 확인 점(동그라미)은 삭제했다: 키보드로 입력하는 활동에는 입력 피드백을 화면에 두지 않는다.

        self.cue_buttons_row = QHBoxLayout()
        self.listen_again_button = QPushButton("한 번 더 듣기")
        self.listen_again_button.setStyleSheet(pill_button_style(COLOR_ACCENT_LISTEN))
        self.listen_again_button.setCursor(Qt.PointingHandCursor)
        self.listen_again_button.clicked.connect(self.listen_again_clicked.emit)

        self.start_now_button = QPushButton("바로 시작")
        self.start_now_button.setStyleSheet(pill_button_style(COLOR_ACCENT_LISTEN))
        self.start_now_button.setCursor(Qt.PointingHandCursor)
        self.start_now_button.clicked.connect(self.start_now_clicked.emit)

        self.cue_buttons_row.addWidget(self.listen_again_button)
        self.cue_buttons_row.addWidget(self.start_now_button)
        outer.addLayout(self.cue_buttons_row)
        self.set_cue_buttons_visible(False)

    def _key_card(self, label: str) -> QWidget:
        card = QLabel(label)
        card.setAlignment(Qt.AlignCenter)
        font = card.font()
        font.setPixelSize(size_px("key_card"))
        font.setBold(True)
        card.setFont(font)
        side = max(90, card.fontMetrics().height() + 24)  # 화면 배율이 커도 글자가 카드 밖으로 잘리지 않게
        card.setFixedSize(side, side)
        card.setStyleSheet(
            f"background-color: {COLOR_ICON_BG_TEAL}; color: {COLOR_TITLE_TEXT}; border-radius: 12px;"
        )
        return card

    def set_cue_buttons_visible(self, visible: bool) -> None:
        self.listen_again_button.setVisible(visible)
        self.start_now_button.setVisible(visible)

    def set_key_cards_visible(self, visible: bool) -> None:
        self.f_card.setVisible(visible)
        self.j_card.setVisible(visible)

    def set_voice_playing(self, playing: bool) -> None:
        self.voice_icon.setVisible(playing)
