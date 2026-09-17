from statistics import mean

from PyQt5.QtWidgets import QGridLayout, QHBoxLayout, QLabel, QProgressBar, QScrollArea, QVBoxLayout, QWidget

from activities.dictation.config import BATCH_SIZE, compute_total_blocks
from activities.dictation.notes import generate_info_processing_note
from activities.dictation.question_bank import load_question_bank
from activities.dictation.repository import load_session_trials
from report.counselor_aggregates import data_quality_counts
from report.dictation_report import summarize_session
from report.interpretation_guard import VOICE_DATA_POLICY_SHORT, render_observation
from ui.counselor_design_tokens import COLOR_ACCENT, COLOR_CAPTION_TEXT, COLOR_TITLE_TEXT
from ui.counselor.widgets_common import DisclaimerBanner, MetricCard, SectionTitle


class SessionOverviewScreen(QWidget):
    """3-1. 세션 개요."""

    def __init__(self, session_id: str, parent=None):
        super().__init__(parent)
        self.session_id = session_id

        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        outer = QVBoxLayout(self)
        outer.addWidget(scroll)

        container = QWidget()
        self.layout = QVBoxLayout(container)
        self.layout.setSpacing(16)
        scroll.setWidget(container)

        self.refresh()

    def refresh(self) -> None:
        while self.layout.count():
            item = self.layout.takeAt(0)
            if item.widget():
                item.widget().deleteLater()

        trials = load_session_trials(self.session_id)
        report = summarize_session(self.session_id)
        total_questions = len(load_question_bank())

        self.layout.addWidget(SectionTitle(f"세션 개요 — {self.session_id}"))

        header_grid = QGridLayout()
        total_duration = sum(t.trial_duration_sec for t in trials)
        avg_trial_duration = mean(t.trial_duration_sec for t in trials) if trials else 0.0
        completion_rate = (len(trials) / total_questions * 100) if total_questions else 0.0
        total_blocks = compute_total_blocks(total_questions, BATCH_SIZE)

        cards = [
            MetricCard(f"{len(trials)}/{total_questions}", "완료 문항 / 전체 문항"),
            MetricCard("완료" if len(trials) >= total_questions else "미완료", "세션 완료 여부"),
            MetricCard(f"{total_duration:.0f}초", "총 소요 시간"),
            MetricCard(f"{BATCH_SIZE} / {total_blocks}", "블록 크기 / 전체 블록 수"),
            MetricCard(f"{avg_trial_duration:.1f}초", "평균 문항 수행 시간"),
            MetricCard(f"{completion_rate:.0f}%", "활동 완료율"),
            MetricCard(f"{report.correct_rate * 100:.0f}%", "종합 정확도"),
            MetricCard(f"{report.order_accuracy_avg * 100:.0f}%", "순서 정확도"),
        ]
        for i, card in enumerate(cards):
            header_grid.addWidget(card, i // 4, i % 4)
        self.layout.addLayout(header_grid)

        delay = report.response_delay_stats
        delay_row = QHBoxLayout()
        delay_row.addWidget(MetricCard(f"{delay.mean:.2f}초", "발화지연 평균", is_reference=True))
        delay_row.addWidget(MetricCard(f"{delay.median:.2f}초", "발화지연 중앙값", is_reference=True))
        delay_row.addWidget(MetricCard(f"{delay.sd:.2f}초", "발화지연 변동성(SD)", is_reference=True))
        self.layout.addLayout(delay_row)

        self.layout.addWidget(SectionTitle("평가 영역별 결과"))
        self.layout.addLayout(self._build_domain_scores(report))

        self.layout.addWidget(SectionTitle("데이터 품질 요약"))
        self.layout.addWidget(self._build_data_quality_bar(trials))

        self.layout.addWidget(DisclaimerBanner())
        self.layout.addStretch(1)

    def _build_domain_scores(self, report) -> QGridLayout:
        grid = QGridLayout()

        def add_score_row(row: int, label: str, score: float) -> None:
            grid.addWidget(QLabel(label), row, 0)
            bar = QProgressBar()
            bar.setRange(0, 100)
            bar.setValue(int(round(score)))
            bar.setFormat(f"{score:.0f}점")
            bar.setStyleSheet(f"QProgressBar::chunk {{ background-color: {COLOR_ACCENT}; }}")
            grid.addWidget(bar, row, 1)

        add_score_row(0, "청각 기억", report.memory_score)
        add_score_row(1, "청각 지속적 주의력", report.sustained_attention_score)

        info_note = render_observation(
            generate_info_processing_note(
                phonetic_similar_count=round(
                    (report.substitution_phonetic_rate + report.substitution_pronunciation_based_correct_rate) * 100
                ),
                semantic_similar_count=round(report.substitution_semantic_rate * 100),
            )
        )
        grid.addWidget(QLabel("청각 정보 처리"), 2, 0)
        info_label = QLabel(f"점수화 안 함 · {info_note or ''}")
        info_label.setWordWrap(True)
        info_label.setStyleSheet(f"color: {COLOR_CAPTION_TEXT};")
        grid.addWidget(info_label, 2, 1)

        grid.addWidget(QLabel("반응 속도"), 3, 0)
        delay_note = QLabel(f"참고 지표 · 평균 {report.response_delay_stats.mean:.2f}초 (점수화 안 함)")
        delay_note.setStyleSheet(f"color: {COLOR_CAPTION_TEXT};")
        grid.addWidget(delay_note, 3, 1)

        grid.addWidget(QLabel("청각 선택적 주의"), 4, 0)
        na_label = QLabel("해당 없음 (배경 소음/경쟁 화자가 없는 활동)")
        na_label.setStyleSheet(f"color: {COLOR_CAPTION_TEXT};")
        grid.addWidget(na_label, 4, 1)

        return grid

    def _build_data_quality_bar(self, trials) -> QWidget:
        counts = data_quality_counts(trials)
        row = QHBoxLayout()
        container = QWidget()
        container.setLayout(row)

        row.addWidget(MetricCard(str(counts.stt_processed_normally), "STT 정상 처리"))
        row.addWidget(MetricCard(str(counts.low_confidence_count), "신뢰도 낮음 건수"))
        row.addWidget(MetricCard(str(counts.analysis_failed_count), "분석 실패"))
        row.addWidget(MetricCard(str(counts.blank_response_count), "무응답/누락 데이터"))
        row.addWidget(MetricCard(VOICE_DATA_POLICY_SHORT, "음성 원본", is_reference=True))
        return container
