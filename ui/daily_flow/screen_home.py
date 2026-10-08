from typing import Callable, Optional

from PyQt5.QtCore import Qt
from PyQt5.QtWidgets import QHBoxLayout, QLabel, QVBoxLayout, QWidget

from core.daily.daily_aggregates import current_streak_days, this_week_participation, todays_summary
from ui.daily_flow.bottom_nav import BottomNav
from ui.design_tokens import COLOR_ACCENT_LISTEN, COLOR_BODY_TEXT, COLOR_CAPTION_TEXT, COLOR_CARD_BACKGROUND, COLOR_TITLE_TEXT

_WEEKDAY_LABELS_KO = ["월", "화", "수", "목", "금", "토", "일"]


class HomeScreen(QWidget):
    """3-7. 홈(대시보드). 정확도 추이는 여기 표시하지 않는다 - 내 기록에서만."""

    def __init__(self, parent=None):
        super().__init__(parent)
        self.user_id: str | None = None
        self.gate_check: Optional[Callable[[], bool]] = None  # True면 참여 평가 전이라 점수를 그리지 않는다

        outer = QVBoxLayout(self)
        outer.setContentsMargins(24, 24, 24, 12)
        outer.setSpacing(16)

        title = QLabel("홈")
        font = title.font()
        font.setPointSize(18)
        font.setBold(True)
        title.setFont(font)
        title.setStyleSheet(f"color: {COLOR_TITLE_TEXT}; background: transparent;")
        outer.addWidget(title)

        self.today_card = QWidget()
        self.today_card.setStyleSheet(f"background-color: {COLOR_CARD_BACKGROUND}; border-radius: 12px;")
        today_layout = QVBoxLayout(self.today_card)
        self.today_label = QLabel("")
        self.today_label.setStyleSheet(f"color: {COLOR_TITLE_TEXT}; background: transparent; font-weight: bold;")
        self.today_score_label = QLabel("")
        self.today_score_label.setStyleSheet(f"color: {COLOR_BODY_TEXT}; background: transparent;")
        today_layout.addWidget(self.today_label)
        today_layout.addWidget(self.today_score_label)
        outer.addWidget(self.today_card)

        self.streak_label = QLabel("")
        self.streak_label.setStyleSheet(f"color: {COLOR_ACCENT_LISTEN}; background: transparent; font-weight: bold;")
        outer.addWidget(self.streak_label)

        week_label = QLabel("이번 주 참여")
        week_label.setStyleSheet(f"color: {COLOR_CAPTION_TEXT}; background: transparent; font-size: 11px;")
        outer.addWidget(week_label)

        self.week_row = QHBoxLayout()
        outer.addLayout(self.week_row)

        outer.addStretch(1)

        self.bottom_nav = BottomNav()
        self.bottom_nav.set_active("home")
        outer.addWidget(self.bottom_nav)

        self.refresh()

    def set_user(self, user_id: str) -> None:
        self.user_id = user_id
        self.refresh()

    def refresh(self) -> None:
        if not self.user_id:
            return

        summary = None if (self.gate_check and self.gate_check()) else todays_summary(self.user_id)
        if self.gate_check and self.gate_check():
            self.today_label.setText("참여 평가를 마친 뒤에 오늘의 기록을 볼 수 있어요")
            self.today_score_label.setText("")
        elif summary:
            self.today_label.setText(f"오늘의 기록: 완료 활동 {summary['completed_activity_count']}개")
            if summary.get("activity_results"):
                # 활동별로 따로 보여준다(활동 간 합산·평균 없음)
                self.today_score_label.setText("\n".join(
                    f"{r['display_name']} {r['allocation_score']:.0f}%" if r.get("allocation_score") is not None
                    else f"{r['display_name']} 완료"
                    for r in summary["activity_results"]
                ))
            else:
                self.today_score_label.setText(f"오늘의 결과: {summary['overall_score_percent']:.0f}점")
        else:
            self.today_label.setText("아직 오늘 활동을 하지 않았어요")
            self.today_score_label.setText("")

        streak = current_streak_days(self.user_id)
        self.streak_label.setText(f"연속 참여 {streak}일째")

        while self.week_row.count():
            item = self.week_row.takeAt(0)
            if item.widget():
                item.widget().deleteLater()

        participation = this_week_participation(self.user_id)
        for label, participated in zip(_WEEKDAY_LABELS_KO, participation):
            col = QVBoxLayout()
            dot = QLabel("●" if participated else "○")
            dot.setAlignment(Qt.AlignHCenter)
            dot.setStyleSheet(f"color: {COLOR_ACCENT_LISTEN if participated else COLOR_CAPTION_TEXT}; background: transparent;")
            day_label = QLabel(label)
            day_label.setAlignment(Qt.AlignHCenter)
            day_label.setStyleSheet(f"color: {COLOR_CAPTION_TEXT}; background: transparent; font-size: 10px;")
            col.addWidget(dot)
            col.addWidget(day_label)
            self.week_row.addLayout(col)
