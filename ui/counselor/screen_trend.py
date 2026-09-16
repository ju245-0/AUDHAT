import re
from collections import defaultdict
from datetime import datetime
from statistics import mean
from typing import Optional

from matplotlib.backends.backend_qt5agg import FigureCanvasQTAgg
from matplotlib.figure import Figure
from PyQt5.QtWidgets import QHBoxLayout, QVBoxLayout, QWidget

from activities.dictation.repository import list_session_summaries_for_user
from ui.counselor_design_tokens import configure_matplotlib_for_korean
from ui.counselor.widgets_common import CaptionLabel, MetricCard, SectionTitle

_SESSION_ID_DATE_RE = re.compile(r"SESSION_(\d{8})_(\d{6})")


def _parse_session_datetime(session_id: str) -> Optional[datetime]:
    match = _SESSION_ID_DATE_RE.match(session_id)
    if not match:
        return None
    return datetime.strptime(match.group(1) + match.group(2), "%Y%m%d%H%M%S")


class TrendScreen(QWidget):
    """3-9. 기간별 추이 (여러 세션에 걸친 변화 - 블록별 수행은 세션 '내', 이 화면은 세션 '간')."""

    def __init__(self, user_id: str, parent=None):
        super().__init__(parent)
        configure_matplotlib_for_korean()
        self.user_id = user_id

        layout = QVBoxLayout(self)
        layout.addWidget(SectionTitle("기간별 추이"))
        layout.addWidget(CaptionLabel("블록별 수행은 하나의 세션 안에서의 변화를, 이 화면은 여러 세션에 걸친 변화를 보여줌"))

        self.canvas = FigureCanvasQTAgg(Figure(figsize=(6, 3)))
        layout.addWidget(self.canvas)

        self.cards_row = QHBoxLayout()
        layout.addLayout(self.cards_row)
        layout.addStretch(1)

        self.refresh()

    def refresh(self) -> None:
        summaries = list_session_summaries_for_user(self.user_id)
        by_week: dict[tuple, list] = defaultdict(list)
        for summary in summaries:
            dt = _parse_session_datetime(summary.session_id)
            key = dt.isocalendar()[:2] if dt else (0, 0)
            by_week[key].append(summary)

        weeks = sorted(by_week.keys())
        week_accuracy = [mean(mean(s.accuracy_trend) for s in by_week[w] if s.accuracy_trend) for w in weeks]
        week_omission = [mean(s.error_type_profile.get("omission", 0.0) for s in by_week[w]) for w in weeks]
        week_delay = [mean(s.response_delay_stats.mean for s in by_week[w]) for w in weeks]

        self.canvas.figure.clear()
        ax = self.canvas.figure.add_subplot(111)
        if weeks:
            xs = [f"{y}-W{w}" for y, w in weeks]
            ax.plot(xs, [a * 100 for a in week_accuracy], marker="o", color="#3D8B85")
        ax.set_title("주차별 평균 정확도")
        ax.set_ylabel("정확도(%)")
        ax.set_ylim(0, 105)
        self.canvas.figure.tight_layout()
        self.canvas.draw()

        while self.cards_row.count():
            item = self.cards_row.takeAt(0)
            if item.widget():
                item.widget().deleteLater()

        if weeks:
            first_acc, last_acc = week_accuracy[0], week_accuracy[-1]
            first_om, last_om = week_omission[0], week_omission[-1]
            first_delay, last_delay = week_delay[0], week_delay[-1]

            self.cards_row.addWidget(
                MetricCard(f"{first_acc * 100:.0f}% → {last_acc * 100:.0f}%", "정확도 (1주차 → 마지막 주차)")
            )
            self.cards_row.addWidget(
                MetricCard(f"{first_om * 100:.0f}% → {last_om * 100:.0f}%", "누락 오류율 (1주차 → 마지막 주차)")
            )
            self.cards_row.addWidget(
                MetricCard(f"{first_delay:.2f}초 → {last_delay:.2f}초", "발화지연 (1주차 → 마지막 주차)", is_reference=True)
            )
        else:
            self.cards_row.addWidget(MetricCard("-", "아직 비교할 세션 데이터가 없음"))
