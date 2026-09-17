from typing import Callable, Optional

from PyQt5.QtGui import QColor
from PyQt5.QtWidgets import QTableWidget, QTableWidgetItem, QVBoxLayout, QWidget

from activities.dictation.repository import load_session_trials
from ui.counselor_design_tokens import accuracy_color
from ui.counselor.widgets_common import SectionTitle

_COLUMNS = [
    "문항",
    "난이도",
    "단어수",
    "정확도",
    "누락",
    "추가",
    "발음유사",
    "발음기반정답",
    "의미유사",
    "무관",
    "도치",
    "발화지연",
    "비고",
]

_LOW_CONFIDENCE_ROW_BG = "#FBEDE8"


class TrialListScreen(QWidget):
    """3-3. 문항 목록. 행 클릭 시 문항 상세로 이동한다."""

    def __init__(self, session_id: str, on_row_selected: Optional[Callable[[int], None]] = None, parent=None):
        super().__init__(parent)
        self.session_id = session_id
        self.on_row_selected = on_row_selected

        layout = QVBoxLayout(self)
        layout.addWidget(SectionTitle("문항 목록"))

        self.table = QTableWidget()
        self.table.setColumnCount(len(_COLUMNS))
        self.table.setHorizontalHeaderLabels(_COLUMNS)
        self.table.horizontalHeader().setStretchLastSection(True)
        self.table.setEditTriggers(QTableWidget.NoEditTriggers)
        self.table.setSelectionBehavior(QTableWidget.SelectRows)
        self.table.cellClicked.connect(self._on_cell_clicked)
        layout.addWidget(self.table)

        self.refresh()

    def refresh(self) -> None:
        self._trials = load_session_trials(self.session_id)
        self.table.setRowCount(len(self._trials))

        for row, trial in enumerate(self._trials):
            counts = {
                "omission": 0,
                "insertion": 0,
                "phonetic": 0,
                "pronunciation_based_correct": 0,
                "semantic": 0,
                "unrelated": 0,
                "transposition": 0,
            }
            has_low_confidence = False
            for error in trial.word_level_errors:
                if error.low_confidence:
                    has_low_confidence = True
                if error.error_type == "omission":
                    counts["omission"] += 1
                elif error.error_type == "insertion":
                    counts["insertion"] += 1
                elif error.error_type == "transposition":
                    counts["transposition"] += 1
                elif error.error_type == "substitution":
                    if error.sub_type == "phonetic_similar":
                        counts["phonetic"] += 1
                    elif error.sub_type == "pronunciation_based_correct":
                        counts["pronunciation_based_correct"] += 1
                    elif error.is_semantic_similar not in (None, 0):
                        counts["semantic"] += 1
                    else:
                        counts["unrelated"] += 1

            delay_text = f"{trial.response_delay_sec:.2f}초" if trial.response_delay_sec is not None else "-"
            values = [
                str(trial.trial_index),
                str(trial.sentence_difficulty_level),
                str(trial.sentence_word_count),
                f"{trial.sentence_meaning_score * 100:.0f}%",
                str(counts["omission"]),
                str(counts["insertion"]),
                str(counts["phonetic"]),
                str(counts["pronunciation_based_correct"]),
                str(counts["semantic"]),
                str(counts["unrelated"]),
                str(counts["transposition"]),
                delay_text,
                "신뢰도 낮음" if has_low_confidence else "",
            ]
            for col, value in enumerate(values):
                item = QTableWidgetItem(value)
                if col == 3:
                    item.setForeground(QColor(accuracy_color(trial.sentence_meaning_score)))
                self.table.setItem(row, col, item)

            if has_low_confidence:
                for col in range(len(_COLUMNS)):
                    self.table.item(row, col).setBackground(QColor(_LOW_CONFIDENCE_ROW_BG))

        self.table.resizeColumnsToContents()

    def _on_cell_clicked(self, row: int, _col: int) -> None:
        if self.on_row_selected and 0 <= row < len(self._trials):
            self.on_row_selected(self._trials[row].trial_index)
