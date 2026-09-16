import matplotlib
from matplotlib.backends.backend_qt5agg import FigureCanvasQTAgg
from matplotlib.figure import Figure

matplotlib.rcParams["font.family"] = "Malgun Gothic"  # Windows 기본 한글 폰트 (그래프 라벨 깨짐 방지)
matplotlib.rcParams["axes.unicode_minus"] = False
from PyQt5.QtWidgets import (
    QComboBox,
    QGridLayout,
    QGroupBox,
    QHBoxLayout,
    QLabel,
    QScrollArea,
    QVBoxLayout,
    QWidget,
)

from activities.dictation.repository import apply_counselor_semantic_review, load_session_trials
from report.dictation_report import SessionSummary, summarize_session

_SEMANTIC_LABELS = {None: "미정", True: "예", False: "아니오"}
_SEMANTIC_VALUES = {label: value for value, label in _SEMANTIC_LABELS.items()}


class CounselorReviewWindow(QWidget):
    """상담가 모드: 세션 요약 + 변형 오류 의미유사 체크 UI (스펙 9)."""

    def __init__(self, session_id: str):
        super().__init__()
        self.session_id = session_id
        self.setWindowTitle(f"AUDHAT 상담가 모드 - 세션 {session_id}")
        self.resize(1000, 800)

        main_layout = QVBoxLayout(self)

        self.summary_box = QGroupBox("세션 요약")
        self.summary_layout = QVBoxLayout()
        self.summary_box.setLayout(self.summary_layout)
        main_layout.addWidget(self.summary_box)

        charts_layout = QHBoxLayout()
        self.error_trend_canvas = FigureCanvasQTAgg(Figure(figsize=(5, 3)))
        self.duration_canvas = FigureCanvasQTAgg(Figure(figsize=(5, 3)))
        charts_layout.addWidget(self.error_trend_canvas)
        charts_layout.addWidget(self.duration_canvas)
        main_layout.addLayout(charts_layout)

        main_layout.addWidget(QLabel("문항별 변형 오류 검토 (의미가 유사한가요?)"))
        self.trials_scroll = QScrollArea()
        self.trials_scroll.setWidgetResizable(True)
        self.trials_container = QWidget()
        self.trials_layout = QVBoxLayout(self.trials_container)
        self.trials_scroll.setWidget(self.trials_container)
        main_layout.addWidget(self.trials_scroll)

        self.refresh()

    def refresh(self) -> None:
        summary = summarize_session(self.session_id)
        self._render_summary(summary)
        self._render_charts(summary)
        self._render_trials()

    def _clear_layout(self, layout) -> None:
        while layout.count():
            item = layout.takeAt(0)
            widget = item.widget()
            if widget is not None:
                widget.deleteLater()
            elif item.layout() is not None:
                self._clear_layout(item.layout())

    def _render_summary(self, summary: SessionSummary) -> None:
        self._clear_layout(self.summary_layout)

        def add_row(text: str) -> None:
            self.summary_layout.addWidget(QLabel(text))

        add_row(f"정답률: {summary.correct_rate:.1%}   |   누락률: {summary.omission_rate:.1%}   |   추가율: {summary.insertion_rate:.1%}")
        add_row(
            f"변형률: {summary.substitution_rate:.1%} "
            f"(발음유사 {summary.substitution_phonetic_rate:.0%} / "
            f"의미유사 {summary.substitution_semantic_rate:.0%} / "
            f"무관 {summary.substitution_unrelated_rate:.0%})"
        )
        add_row(f"청각 기억 점수: {summary.memory_score:.1f}점   |   청각 지속적 주의력 점수: {summary.sustained_attention_score:.1f}점")
        add_row(f"청각 정보 처리: {summary.info_processing_note}")

        if summary.response_delay_raw_sec:
            avg_delay = sum(summary.response_delay_raw_sec) / len(summary.response_delay_raw_sec)
            delays_text = ", ".join(f"{d:.2f}" for d in summary.response_delay_raw_sec)
        else:
            avg_delay = 0.0
            delays_text = "-"
        add_row(f"[참고용 원자료, 점수 아님] 반응 속도 평균: {avg_delay:.2f}초 (문항별: {delays_text})")

    def _render_charts(self, summary: SessionSummary) -> None:
        self.error_trend_canvas.figure.clear()
        ax1 = self.error_trend_canvas.figure.add_subplot(111)
        if summary.session_elapsed_vs_error_rate:
            xs, ys = zip(*summary.session_elapsed_vs_error_rate)
            ax1.plot(xs, ys, marker="o")
        ax1.set_title("세션 경과 시간에 따른 오류율")
        ax1.set_xlabel("경과 시간(초)")
        ax1.set_ylabel("오류율")
        self.error_trend_canvas.draw()

        self.duration_canvas.figure.clear()
        ax2 = self.duration_canvas.figure.add_subplot(111)
        if summary.trial_duration_by_index:
            xs, ys = zip(*summary.trial_duration_by_index)
            ax2.bar(xs, ys)
        ax2.set_title("문항별 소요 시간")
        ax2.set_xlabel("문항 순번")
        ax2.set_ylabel("소요 시간(초)")
        self.duration_canvas.draw()

    def _render_trials(self) -> None:
        self._clear_layout(self.trials_layout)

        for trial in load_session_trials(self.session_id):
            substitutions = [e for e in trial.word_level_errors if e.error_type == "substitution"]
            if not substitutions:
                continue

            group = QGroupBox(f"문항 {trial.trial_index}: {trial.original_text}")
            grid = QGridLayout()
            group.setLayout(grid)

            for col, header in enumerate(["원문 단어", "응답 단어", "발음유사 자동판정", "의미가 유사한가요?"]):
                grid.addWidget(QLabel(header), 0, col)

            for row, error in enumerate(substitutions, start=1):
                grid.addWidget(QLabel(error.surface_form or ""), row, 0)
                grid.addWidget(QLabel(error.response_form or ""), row, 1)
                grid.addWidget(QLabel("예" if error.sub_type == "phonetic_similar" else "아니오"), row, 2)

                combo = QComboBox()
                combo.addItems(["미정", "예", "아니오"])
                combo.setCurrentText(_SEMANTIC_LABELS[error.is_semantic_similar])
                combo.currentTextChanged.connect(self._make_review_handler(trial.trial_index, error.word_id))
                grid.addWidget(combo, row, 3)

            self.trials_layout.addWidget(group)

    def _make_review_handler(self, trial_index: int, word_id: str):
        def handler(selected_label: str) -> None:
            apply_counselor_semantic_review(self.session_id, trial_index, word_id, _SEMANTIC_VALUES[selected_label])
            self.refresh()

        return handler
