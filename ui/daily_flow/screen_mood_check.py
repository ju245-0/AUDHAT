from PyQt5.QtCore import Qt, pyqtSignal
from PyQt5.QtWidgets import QButtonGroup, QHBoxLayout, QLabel, QPushButton, QVBoxLayout, QWidget

from ui.daily_flow.mood_icon import MOOD_LABELS_KO, MOOD_ORDER, MoodIcon
from ui.design_tokens import COLOR_ACCENT_LISTEN, COLOR_BODY_TEXT, COLOR_TITLE_TEXT, pill_button_style


class _MoodOption(QWidget):
    def __init__(self, mood: str, on_clicked, parent=None):
        super().__init__(parent)
        self.mood = mood
        self.selected = False
        self._on_clicked = on_clicked
        self.setCursor(Qt.PointingHandCursor)

        layout = QVBoxLayout(self)
        layout.setAlignment(Qt.AlignHCenter)
        self.icon = MoodIcon(mood)
        layout.addWidget(self.icon, alignment=Qt.AlignHCenter)

        label = QLabel(MOOD_LABELS_KO[mood])
        label.setAlignment(Qt.AlignHCenter)
        label.setStyleSheet(f"color: {COLOR_BODY_TEXT}; background: transparent; font-size: 10px;")
        layout.addWidget(label)

    def set_selected(self, selected: bool) -> None:
        self.selected = selected
        self.setStyleSheet(f"background-color: {'#E9F1EF' if selected else 'transparent'}; border-radius: 12px;")

    def mousePressEvent(self, event) -> None:
        self._on_clicked(self.mood)
        super().mousePressEvent(event)


class MoodCheckScreen(QWidget):
    """3-3. 기분 체크."""

    next_clicked = pyqtSignal(str)  # mood_rating

    def __init__(self, parent=None):
        super().__init__(parent)
        self._selected_mood: str | None = None
        self._options: dict[str, _MoodOption] = {}

        outer = QVBoxLayout(self)
        outer.setAlignment(Qt.AlignCenter)
        outer.setSpacing(20)

        self.caption_label = QLabel("")
        self.caption_label.setAlignment(Qt.AlignHCenter)
        font = self.caption_label.font()
        font.setPointSize(16)
        font.setBold(True)
        self.caption_label.setFont(font)
        self.caption_label.setStyleSheet(f"color: {COLOR_TITLE_TEXT}; background: transparent;")
        outer.addWidget(self.caption_label)

        prompt = QLabel("지금 기분이 어떤가요?")
        prompt.setAlignment(Qt.AlignHCenter)
        prompt.setStyleSheet(f"color: {COLOR_BODY_TEXT}; background: transparent;")
        outer.addWidget(prompt)

        options_row = QHBoxLayout()
        for mood in MOOD_ORDER:
            option = _MoodOption(mood, self._on_option_clicked)
            self._options[mood] = option
            options_row.addWidget(option)
        outer.addLayout(options_row)

        self.next_button = QPushButton("다음")
        self.next_button.setStyleSheet(pill_button_style(COLOR_ACCENT_LISTEN))
        self.next_button.setCursor(Qt.PointingHandCursor)
        self.next_button.setEnabled(False)
        self.next_button.clicked.connect(self._on_next_clicked)
        outer.addWidget(self.next_button, alignment=Qt.AlignHCenter)

    def set_activity_name(self, activity_display_name: str) -> None:
        self.caption_label.setText(f"{activity_display_name}을 마쳤어요")
        self._selected_mood = None
        self.next_button.setEnabled(False)
        for option in self._options.values():
            option.set_selected(False)

    def _on_option_clicked(self, mood: str) -> None:
        self._selected_mood = mood
        for m, option in self._options.items():
            option.set_selected(m == mood)
        self.next_button.setEnabled(True)

    def _on_next_clicked(self) -> None:
        if self._selected_mood:
            self.next_clicked.emit(self._selected_mood)
