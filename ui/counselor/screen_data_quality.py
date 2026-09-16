from PyQt5.QtWidgets import QGridLayout, QScrollArea, QTableWidget, QTableWidgetItem, QVBoxLayout, QWidget

from activities.dictation.repository import load_session_trials
from report.counselor_aggregates import (
    blank_response_trials,
    data_quality_counts,
    low_confidence_trials,
    vad_anomaly_trials,
)
from report.interpretation_guard import (
    recommendation_recheck_blank_response,
    recommendation_recheck_low_confidence,
    recommendation_recheck_vad_anomaly,
)
from ui.counselor.widgets_common import MetricCard, SectionTitle, VoiceDataPolicyBanner

_ISSUE_TABLE_COLUMNS = ["문항", "이슈", "상세", "해석 권장사항"]


class DataQualityScreen(QWidget):
    """3-8. 데이터 품질."""

    def __init__(self, session_id: str, parent=None):
        super().__init__(parent)
        self.session_id = session_id

        scroll = QScrollArea()
        scroll.setWidgetResizable(True)
        outer = QVBoxLayout(self)
        outer.addWidget(scroll)

        container = QWidget()
        self.layout = QVBoxLayout(container)
        scroll.setWidget(container)

        self.layout.addWidget(SectionTitle("데이터 품질 요약"))
        self.cards_grid = QGridLayout()
        self.layout.addLayout(self.cards_grid)

        self.layout.addWidget(SectionTitle("주의가 필요한 문항"))
        self.issue_table = QTableWidget()
        self.issue_table.setColumnCount(len(_ISSUE_TABLE_COLUMNS))
        self.issue_table.setHorizontalHeaderLabels(_ISSUE_TABLE_COLUMNS)
        self.issue_table.horizontalHeader().setStretchLastSection(True)
        self.issue_table.setEditTriggers(QTableWidget.NoEditTriggers)
        self.layout.addWidget(self.issue_table)

        self.layout.addWidget(VoiceDataPolicyBanner())
        self.layout.addStretch(1)

        self.refresh()

    def refresh(self) -> None:
        trials = load_session_trials(self.session_id)
        counts = data_quality_counts(trials)

        while self.cards_grid.count():
            item = self.cards_grid.takeAt(0)
            if item.widget():
                item.widget().deleteLater()

        cards = [
            MetricCard(str(counts.completed_trials), "완료 문항"),
            MetricCard(str(counts.stt_processed_normally), "STT 정상 처리"),
            MetricCard(str(counts.low_confidence_count), "신뢰도 낮음 건수"),
            MetricCard(str(counts.vad_anomaly_count), "VAD 이상 가능성"),
            MetricCard(str(counts.analysis_failed_count), "분석 실패"),
            MetricCard(str(counts.blank_response_count), "무응답/누락 데이터"),
        ]
        for i, card in enumerate(cards):
            self.cards_grid.addWidget(card, i // 3, i % 3)

        rows = []
        for trial in low_confidence_trials(trials):
            rows.append((trial.trial_index, "신뢰도 낮음", "단어별 STT 신뢰도가 임계값 이하", recommendation_recheck_low_confidence()))
        for trial in vad_anomaly_trials(trials):
            rows.append((trial.trial_index, "VAD 이상 가능성", "발화 감지 실패 또는 비정상적으로 짧은 발화 구간", recommendation_recheck_vad_anomaly()))
        for trial in blank_response_trials(trials):
            rows.append((trial.trial_index, "무응답", "STT 결과가 비어 있음", recommendation_recheck_blank_response()))

        self.issue_table.setRowCount(len(rows))
        for row_idx, (trial_index, issue, detail, recommendation) in enumerate(rows):
            self.issue_table.setItem(row_idx, 0, QTableWidgetItem(str(trial_index)))
            self.issue_table.setItem(row_idx, 1, QTableWidgetItem(issue))
            self.issue_table.setItem(row_idx, 2, QTableWidgetItem(detail))
            self.issue_table.setItem(row_idx, 3, QTableWidgetItem(recommendation or ""))
        self.issue_table.resizeColumnsToContents()
