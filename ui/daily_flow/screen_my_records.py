from typing import Callable, Optional

from matplotlib.backends.backend_qt5agg import FigureCanvasQTAgg
from matplotlib.figure import Figure
from PyQt5.QtCore import Qt
from PyQt5.QtWidgets import QButtonGroup, QHBoxLayout, QLabel, QListWidget, QListWidgetItem, QPushButton, QVBoxLayout, QWidget

from core.daily.daily_aggregates import accuracy_trend, participation_days_in_period
from ui.counselor_design_tokens import configure_matplotlib_for_korean
from ui.daily_flow.bottom_nav import BottomNav
from ui.design_tokens import COLOR_ACCENT_LISTEN, COLOR_CAPTION_TEXT, COLOR_TITLE_TEXT

_PERIOD_LABELS = [("week", "이번 주"), ("month", "이번 달")]


class MyRecordsScreen(QWidget):
    """3-8. 내 기록. 정확도 추이는 여기서만 보여준다."""

    def __init__(self, parent=None):
        super().__init__(parent)
        configure_matplotlib_for_korean()
        self.user_id: str | None = None
        self.gate_check: Optional[Callable[[], bool]] = None  # True면 참여 평가 전이라 점수·추이를 그리지 않는다
        self._period = "week"

        outer = QVBoxLayout(self)
        outer.setContentsMargins(24, 24, 24, 12)
        outer.setSpacing(12)

        title = QLabel("내 기록")
        font = title.font()
        font.setPointSize(18)
        font.setBold(True)
        title.setFont(font)
        title.setStyleSheet(f"color: {COLOR_TITLE_TEXT}; background: transparent;")
        outer.addWidget(title)

        toggle_row = QHBoxLayout()
        self._period_group = QButtonGroup(self)
        for period_id, label in _PERIOD_LABELS:
            button = QPushButton(label)
            button.setCheckable(True)
            button.setChecked(period_id == "week")
            button.clicked.connect(self._make_period_handler(period_id))
            toggle_row.addWidget(button)
            self._period_group.addButton(button)
        outer.addLayout(toggle_row)

        self.canvas = FigureCanvasQTAgg(Figure(figsize=(5, 2.5)))
        outer.addWidget(self.canvas)

        participation_label = QLabel("참여 기록")
        participation_label.setStyleSheet(f"color: {COLOR_CAPTION_TEXT}; background: transparent; font-size: 11px;")
        outer.addWidget(participation_label)

        self.participation_list = QListWidget()
        outer.addWidget(self.participation_list, stretch=1)

        self.bottom_nav = BottomNav()
        self.bottom_nav.set_active("records")
        outer.addWidget(self.bottom_nav)

    def _make_period_handler(self, period_id: str):
        def handler() -> None:
            self._period = period_id
            self.refresh()

        return handler

    def set_user(self, user_id: str) -> None:
        self.user_id = user_id
        self.refresh()

    def refresh(self) -> None:
        if not self.user_id:
            return

        if self.gate_check and self.gate_check():
            self.canvas.figure.clear()
            self.canvas.draw()
            self.participation_list.clear()
            self.participation_list.addItem(QListWidgetItem("참여 평가를 마친 뒤에 내 기록을 볼 수 있어요"))
            return

        points = accuracy_trend(self.user_id, self._period)
        self.canvas.figure.clear()
        ax = self.canvas.figure.add_subplot(111)
        if points:
            xs = [p.session_date.strftime("%m/%d") for p in points]
            ys = [p.accuracy * 100 for p in points]
            ax.plot(xs, ys, marker="o", color=COLOR_ACCENT_LISTEN)
        ax.set_ylabel("정확도(%)")
        ax.set_ylim(0, 105)
        self.canvas.figure.tight_layout()
        self.canvas.draw()

        self.participation_list.clear()
        for day, participated in reversed(participation_days_in_period(self.user_id, self._period)):
            status = "참여" if participated else "쉼"
            item = QListWidgetItem(f"{day.strftime('%Y-%m-%d (%a)')} · {status}")
            self.participation_list.addItem(item)
