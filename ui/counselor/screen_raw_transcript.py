from PyQt5.QtWidgets import QTableWidget, QTableWidgetItem, QVBoxLayout, QWidget

from activities.dictation.repository import load_session_trials
from ui.counselor.widgets_common import SectionTitle


class RawTranscriptScreen(QWidget):
    """3-2. 원문 보기. 분석 정보(오류유형/배지)는 절대 표시하지 않는다."""

    def __init__(self, session_id: str, parent=None):
        super().__init__(parent)
        self.session_id = session_id

        layout = QVBoxLayout(self)
        layout.addWidget(SectionTitle("원문 보기"))

        self.table = QTableWidget()
        self.table.setColumnCount(3)
        self.table.setHorizontalHeaderLabels(["문항 번호", "제시 문장", "사용자 응답"])
        self.table.horizontalHeader().setStretchLastSection(True)
        self.table.setEditTriggers(QTableWidget.NoEditTriggers)
        layout.addWidget(self.table)

        self.refresh()

    def refresh(self) -> None:
        trials = load_session_trials(self.session_id)
        self.table.setRowCount(len(trials))

        for row, trial in enumerate(trials):
            response_text = trial.stt_text.strip() or "(무응답)"
            self.table.setItem(row, 0, QTableWidgetItem(str(trial.trial_index)))
            self.table.setItem(row, 1, QTableWidgetItem(trial.original_text))
            self.table.setItem(row, 2, QTableWidgetItem(response_text))

        self.table.resizeColumnsToContents()
