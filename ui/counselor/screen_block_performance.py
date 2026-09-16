from matplotlib.backends.backend_qt5agg import FigureCanvasQTAgg
from matplotlib.figure import Figure
from PyQt5.QtWidgets import QHBoxLayout, QTableWidget, QTableWidgetItem, QVBoxLayout, QWidget

from activities.dictation.repository import load_session_summary, load_session_trials
from report.counselor_aggregates import block_stats
from ui.counselor_design_tokens import accuracy_color, configure_matplotlib_for_korean
from ui.counselor.widgets_common import MetricCard, SectionTitle

_COLUMNS = ["블록", "문항 범위", "정확도", "문항 수", "평균 발화지연"]


class BlockPerformanceScreen(QWidget):
    """3-5. 블록별 수행."""

    def __init__(self, session_id: str, parent=None):
        super().__init__(parent)
        configure_matplotlib_for_korean()
        self.session_id = session_id

        layout = QVBoxLayout(self)
        layout.addWidget(SectionTitle("블록별 수행"))

        body = QHBoxLayout()
        layout.addLayout(body)

        left = QVBoxLayout()
        self.table = QTableWidget()
        self.table.setColumnCount(len(_COLUMNS))
        self.table.setHorizontalHeaderLabels(_COLUMNS)
        self.table.setEditTriggers(QTableWidget.NoEditTriggers)
        left.addWidget(self.table)

        self.canvas = FigureCanvasQTAgg(Figure(figsize=(4, 3)))
        left.addWidget(self.canvas)
        body.addLayout(left, stretch=2)

        self.cards_layout = QVBoxLayout()
        body.addLayout(self.cards_layout, stretch=1)

        self.refresh()

    def refresh(self) -> None:
        trials = load_session_trials(self.session_id)
        stats = block_stats(trials)

        self.table.setRowCount(len(stats))
        for row, block in enumerate(stats):
            delay_text = f"{block.avg_response_delay_sec:.2f}초" if block.avg_response_delay_sec is not None else "-"
            values = [
                str(block.block_index),
                f"{block.trial_index_range[0]}~{block.trial_index_range[1]}",
                f"{block.accuracy_mean * 100:.0f}%",
                str(block.trial_count),
                delay_text,
            ]
            for col, value in enumerate(values):
                self.table.setItem(row, col, QTableWidgetItem(value))
        self.table.resizeColumnsToContents()

        self.canvas.figure.clear()
        ax = self.canvas.figure.add_subplot(111)
        if stats:
            xs = [b.block_index for b in stats]
            ys = [b.accuracy_mean * 100 for b in stats]
            colors = [accuracy_color(b.accuracy_mean) for b in stats]
            ax.plot(xs, ys, color="#B0A798", linewidth=1, zorder=1)
            ax.scatter(xs, ys, c=colors, s=80, zorder=2)
        ax.set_title("블록별 정확도")
        ax.set_xlabel("블록")
        ax.set_ylabel("정확도(%)")
        ax.set_ylim(0, 105)
        self.canvas.draw()

        while self.cards_layout.count():
            item = self.cards_layout.takeAt(0)
            if item.widget():
                item.widget().deleteLater()

        summary = load_session_summary(self.session_id)
        if summary:
            self.cards_layout.addWidget(MetricCard(f"{summary.accuracy_variability_sd:.3f}", "문항 간 정확도 변동성(SD)"))
            self.cards_layout.addWidget(
                MetricCard(f"{summary.trial_duration_variability_sd:.2f}초", "문항 소요시간 변동성(SD)")
            )
            delay = summary.response_delay_stats
            self.cards_layout.addWidget(
                MetricCard(f"평균 {delay.mean:.2f}초 · SD {delay.sd:.2f}초", "발화지연", is_reference=True)
            )
        self.cards_layout.addStretch(1)
