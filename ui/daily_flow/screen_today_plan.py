from PyQt5.QtCore import Qt, pyqtSignal
from PyQt5.QtWidgets import QButtonGroup, QHBoxLayout, QLabel, QPushButton, QRadioButton, QVBoxLayout, QWidget

from core.daily.daily_schema import PlannedActivity
from core.daily.personalization import ActivityPlanItem
from ui.daily_flow.bottom_nav import BottomNav
from ui.design_tokens import COLOR_ACCENT_LISTEN, COLOR_BODY_TEXT, COLOR_CAPTION_TEXT, COLOR_TITLE_TEXT, pill_button_style

_ADJUSTMENT_OPTIONS = [("조금", -1), ("보통", 0), ("많이", 1)]


class TodayPlanScreen(QWidget):
    """3-2. 오늘의 활동. 추천 이유는 표시하지 않는다."""

    start_clicked = pyqtSignal(list)  # list[PlannedActivity]

    def __init__(self, parent=None):
        super().__init__(parent)
        self._plan_items: list[ActivityPlanItem] = []
        self._display_names: dict[str, str] = {}
        self._adjustment_group: QButtonGroup | None = None
        self._adjustment_delta = 0

        self.layout_ = QVBoxLayout(self)
        self.layout_.setAlignment(Qt.AlignCenter)
        self.layout_.setSpacing(14)

        self.title_label = self._label("오늘의 활동", COLOR_TITLE_TEXT, 20, bold=True)
        self.layout_.addWidget(self.title_label)

        self.count_label = self._label("", COLOR_BODY_TEXT, 12)
        self.layout_.addWidget(self.count_label)

        self.activity_list_label = self._label("", COLOR_TITLE_TEXT, 13)
        self.layout_.addWidget(self.activity_list_label)

        self.adjustment_caption = QLabel("")
        self.adjustment_caption.setAlignment(Qt.AlignHCenter)
        self.adjustment_caption.setStyleSheet(f"color: {COLOR_CAPTION_TEXT}; background: transparent; font-size: 11px;")
        self.layout_.addWidget(self.adjustment_caption)

        self.adjustment_row = QHBoxLayout()
        self.layout_.addLayout(self.adjustment_row)

        self.start_button = QPushButton("시작하기")
        self.start_button.setStyleSheet(pill_button_style(COLOR_ACCENT_LISTEN))
        self.start_button.setCursor(Qt.PointingHandCursor)
        self.start_button.clicked.connect(self._on_start_clicked)
        self.layout_.addWidget(self.start_button, alignment=Qt.AlignHCenter)

        self.bottom_nav = BottomNav()
        self.bottom_nav.set_active("today")
        self.layout_.addWidget(self.bottom_nav)

    def _label(self, text: str, color: str, point_size: int, bold: bool = False) -> QLabel:
        label = QLabel(text)
        label.setAlignment(Qt.AlignHCenter)
        font = label.font()
        font.setPointSize(point_size)
        font.setBold(bold)
        label.setFont(font)
        label.setStyleSheet(f"color: {color}; background: transparent;")
        label.setWordWrap(True)
        return label

    def set_plan(self, plan_items: list[ActivityPlanItem], display_names: dict[str, str]) -> None:
        self._plan_items = plan_items
        self._display_names = display_names
        self._adjustment_delta = 0

        self.count_label.setText(f"오늘은 활동 {len(plan_items)}개를 준비했어요")
        names_text = "\n".join(display_names.get(item.activity_id, item.activity_id) for item in plan_items)
        self.activity_list_label.setText(names_text)

        while self.adjustment_row.count():
            item = self.adjustment_row.takeAt(0)
            if item.widget():
                item.widget().deleteLater()

        if not plan_items:
            self.adjustment_caption.setText("")
            return

        adjustable = plan_items[0]  # 스펙: 활동 1개에 대해서만 조절 가능 (여기서는 첫 번째 활동)
        self.adjustment_caption.setText(f"{display_names.get(adjustable.activity_id, adjustable.activity_id)} 얼마나 할까요?")

        self._adjustment_group = QButtonGroup(self)
        for label, delta in _ADJUSTMENT_OPTIONS:
            radio = QRadioButton(label)
            radio.setChecked(delta == 0)
            self._adjustment_group.addButton(radio)
            radio.toggled.connect(self._make_adjustment_handler(delta))
            self.adjustment_row.addWidget(radio)

    def _make_adjustment_handler(self, delta: int):
        def handler(checked: bool) -> None:
            if checked:
                self._adjustment_delta = delta

        return handler

    def _on_start_clicked(self) -> None:
        planned = []
        for i, item in enumerate(self._plan_items):
            delta = self._adjustment_delta if i == 0 else 0
            adjusted = max(1, item.system_blocks + delta)
            planned.append(
                PlannedActivity(activity_id=item.activity_id, system_blocks=item.system_blocks, user_adjusted_blocks=adjusted)
            )
        self.start_clicked.emit(planned)
